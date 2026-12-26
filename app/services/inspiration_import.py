"""Polite, rate-limit-safe social post URL canonicalization and metadata resolution."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import re
import threading
import time
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.data.models import InspirationItem

MAX_BATCH_ITEMS = 50
_RETRYABLE_STATUS_CODES = frozenset({429, 502, 503, 504})
_X_HOSTS = frozenset(
    {
        "x.com",
        "www.x.com",
        "mobile.x.com",
        "twitter.com",
        "www.twitter.com",
        "mobile.twitter.com",
        "fxtwitter.com",
        "www.fxtwitter.com",
        "vxtwitter.com",
        "www.vxtwitter.com",
    }
)
_X_STATUS_PATH_RE = re.compile(
    r"^/(?:i/web|(?P<handle>[A-Za-z0-9_]{1,15}))/status/(?P<tweet_id>\d+)(?:/.*)?$"
)
_TRAILING_TCO_RE = re.compile(r"(?:\s+https?://t\.co/[A-Za-z0-9]+)+\s*$")
_DEFAULT_HEADERS = {"User-Agent": "crispy-workbench-mcp/0.1"}


class RequestPacer:
    """Thread-safe minimum-spacing pacer so concurrent workers avoid 429 bursts."""

    def __init__(self, delay_seconds: float = 0.0) -> None:
        self.delay_seconds = max(0.0, float(delay_seconds))
        self._lock = threading.Lock()
        self._next_allowed = 0.0

    def wait(self) -> None:
        if self.delay_seconds <= 0.0:
            return
        with self._lock:
            now = time.monotonic()
            wait_for = self._next_allowed - now
            if wait_for > 0.0:
                scheduled = self._next_allowed
            else:
                scheduled = now
                wait_for = 0.0
            self._next_allowed = scheduled + self.delay_seconds
        if wait_for > 0.0:
            time.sleep(wait_for)


def parse_x_status_url(url: str) -> tuple[str, str] | None:
    """Return (handle, tweet_id) for X/Twitter status URLs, or None."""
    cleaned = (url or "").strip()
    if not cleaned:
        return None
    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() not in ("http", "https"):
        return None
    host = parsed.netloc.lower().split("@")[-1].split(":")[0]
    if host not in _X_HOSTS:
        return None
    match = _X_STATUS_PATH_RE.match(parsed.path)
    if not match:
        return None
    handle = match.group("handle") or "i"
    tweet_id = match.group("tweet_id")
    return handle, tweet_id


def canonicalize_inspiration_url(url: str | None) -> str:
    """Normalize social URLs for reliable duplicate detection."""
    cleaned = (url or "").strip()
    if not cleaned:
        return ""
    x_parts = parse_x_status_url(cleaned)
    if x_parts is not None:
        handle, tweet_id = x_parts
        if handle == "i":
            return f"https://x.com/i/web/status/{tweet_id}"
        return f"https://x.com/{handle}/status/{tweet_id}"
    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() in ("http", "https") and parsed.netloc:
        path = parsed.path
        if len(path) > 1 and path.endswith("/"):
            path = path.rstrip("/")
        return urlunsplit((parsed.scheme.lower(), parsed.netloc.lower(), path, parsed.query, ""))
    return cleaned


def _retry_delay_seconds(
    resp: httpx.Response | None,
    attempt: int,
    base_delay: float = 1.0,
    max_wait: float = 30.0,
) -> float:
    if resp is not None:
        raw_after = (resp.headers.get("retry-after") or "").strip()
        if raw_after:
            try:
                parsed_wait = float(raw_after)
                if parsed_wait >= 0:
                    return min(max_wait, parsed_wait)
            except ValueError:
                pass
    return min(max_wait, base_delay * (2**attempt))


def _clean_post_text(text: str | None) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    cleaned = _TRAILING_TCO_RE.sub("", cleaned).strip()
    return cleaned


def _build_suggested_title(text: str, author_name: str, author_handle: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped[:100]
    label = (author_name or author_handle or "X").strip()
    return f"{label} post"[:100]


def _pick_best_mp4_url(entry: dict[str, Any]) -> str:
    direct = str(entry.get("url") or "").strip()
    variants = entry.get("variants")
    if isinstance(variants, list) and variants:
        mp4_variants: list[tuple[int, str]] = []
        for var in variants:
            if not isinstance(var, dict):
                continue
            v_url = str(var.get("url") or "").strip()
            ctype = str(var.get("content_type") or "").lower()
            if not v_url:
                continue
            if "mp4" in ctype or v_url.lower().split("?", 1)[0].endswith(".mp4"):
                bitrate = int(var.get("bitrate") or 0)
                mp4_variants.append((bitrate, v_url))
        if mp4_variants:
            mp4_variants.sort(key=lambda pair: pair[0], reverse=True)
            return mp4_variants[0][1]
    return direct


def _extract_fxtwitter_media(
    tweet: dict[str, Any],
) -> tuple[list[dict[str, str]], list[str]]:
    media = tweet.get("media")
    if not isinstance(media, dict):
        return [], []
    raw_entries: list[Any] = []
    if isinstance(media.get("all"), list) and media["all"]:
        raw_entries = list(media["all"])
    else:
        for key in ("photos", "videos"):
            bucket = media.get(key)
            if isinstance(bucket, list):
                raw_entries.extend(bucket)

    items: list[dict[str, str]] = []
    alt_texts: list[str] = []
    seen: set[tuple[str, str]] = set()
    for entry in raw_entries:
        if not isinstance(entry, dict):
            continue
        raw_type = str(entry.get("type") or "").strip().lower()
        if raw_type in ("video", "gif", "animated_gif"):
            media_type = "video"
            media_url = _pick_best_mp4_url(entry)
            poster_url = str(entry.get("thumbnail_url") or entry.get("poster_url") or "").strip()
        else:
            media_type = "image"
            media_url = str(entry.get("url") or "").strip()
            poster_url = ""
        if not media_url:
            continue
        dedup_key = (media_type, media_url)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        items.append(
            {
                "media_type": media_type,
                "media_url": media_url,
                "poster_url": poster_url,
            }
        )
        alt = str(entry.get("altText") or entry.get("alt_text") or "").strip()
        if alt:
            alt_texts.append(alt)
    return items, alt_texts


def _parse_fxtwitter_payload(source_url: str, fallback_handle: str, fallback_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    tweet = data.get("tweet")
    if not isinstance(tweet, dict):
        return None
    author = tweet.get("author") if isinstance(tweet.get("author"), dict) else {}
    screen_name = str(author.get("screen_name") or "").strip() or ("" if fallback_handle == "i" else fallback_handle)
    author_name = str(author.get("name") or "").strip()
    author_handle = f"@{screen_name}" if screen_name else ""
    tweet_id = str(tweet.get("id") or fallback_id).strip()
    canonical_url = (
        f"https://x.com/{screen_name}/status/{tweet_id}"
        if screen_name
        else canonicalize_inspiration_url(str(tweet.get("url") or source_url))
    )
    text = _clean_post_text(tweet.get("text"))
    quote = tweet.get("quote") if isinstance(tweet.get("quote"), dict) else None
    quoted_text = _clean_post_text(quote.get("text")) if quote else ""
    quoted_url = canonicalize_inspiration_url(str(quote.get("url") or "")) if quote else ""

    media_items, alt_texts = _extract_fxtwitter_media(tweet)
    if not media_items and quote:
        media_items, alt_texts = _extract_fxtwitter_media(quote)

    return {
        "source_url": source_url,
        "canonical_url": canonical_url,
        "platform": "x",
        "post_id": tweet_id,
        "author_name": author_name,
        "author_handle": author_handle,
        "credit_name": author_handle or author_name,
        "text": text,
        "quoted_text": quoted_text,
        "quoted_url": quoted_url,
        "media_items": media_items,
        "alt_texts": alt_texts,
        "suggested_title": _build_suggested_title(text, author_name, author_handle),
        "stats": {
            "likes": tweet.get("likes"),
            "views": tweet.get("views"),
            "retweets": tweet.get("retweets"),
        },
        "provider": "fxtwitter",
    }


def _extract_vxtwitter_media(data: dict[str, Any]) -> tuple[list[dict[str, str]], list[str]]:
    raw_entries = data.get("media_extended")
    items: list[dict[str, str]] = []
    alt_texts: list[str] = []
    seen: set[tuple[str, str]] = set()
    if isinstance(raw_entries, list) and raw_entries:
        for entry in raw_entries:
            if not isinstance(entry, dict):
                continue
            raw_type = str(entry.get("type") or "").strip().lower()
            media_type = "video" if raw_type in ("video", "gif", "animated_gif") else "image"
            media_url = str(entry.get("url") or "").strip()
            poster_url = str(entry.get("thumbnail_url") or "").strip() if media_type == "video" else ""
            if not media_url:
                continue
            key = (media_type, media_url)
            if key in seen:
                continue
            seen.add(key)
            items.append(
                {
                    "media_type": media_type,
                    "media_url": media_url,
                    "poster_url": poster_url,
                }
            )
            alt = str(entry.get("altText") or "").strip()
            if alt:
                alt_texts.append(alt)
    elif isinstance(data.get("mediaURLs"), list):
        for raw_url in data["mediaURLs"]:
            media_url = str(raw_url or "").strip()
            if not media_url:
                continue
            lower_path = urlsplit(media_url).path.lower()
            media_type = "video" if lower_path.endswith((".mp4", ".mov", ".webm", ".m4v")) else "image"
            key = (media_type, media_url)
            if key in seen:
                continue
            seen.add(key)
            items.append({"media_type": media_type, "media_url": media_url, "poster_url": ""})
    return items, alt_texts


def _parse_vxtwitter_payload(source_url: str, fallback_handle: str, fallback_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(data, dict) or ("text" not in data and "mediaURLs" not in data and "media_extended" not in data):
        return None
    screen_name = str(data.get("user_screen_name") or "").strip() or ("" if fallback_handle == "i" else fallback_handle)
    author_name = str(data.get("user_name") or "").strip()
    author_handle = f"@{screen_name}" if screen_name else ""
    tweet_id = str(data.get("tweetID") or fallback_id).strip()
    canonical_url = (
        f"https://x.com/{screen_name}/status/{tweet_id}"
        if screen_name
        else canonicalize_inspiration_url(str(data.get("tweetURL") or source_url))
    )
    text = _clean_post_text(data.get("text"))
    qrt = data.get("qrt") if isinstance(data.get("qrt"), dict) else None
    quoted_text = _clean_post_text(qrt.get("text")) if qrt else ""
    quoted_url = canonicalize_inspiration_url(str(data.get("qrtURL") or (qrt.get("tweetURL") if qrt else "") or ""))

    media_items, alt_texts = _extract_vxtwitter_media(data)
    if not media_items and qrt:
        media_items, alt_texts = _extract_vxtwitter_media(qrt)

    return {
        "source_url": source_url,
        "canonical_url": canonical_url,
        "platform": "x",
        "post_id": tweet_id,
        "author_name": author_name,
        "author_handle": author_handle,
        "credit_name": author_handle or author_name,
        "text": text,
        "quoted_text": quoted_text,
        "quoted_url": quoted_url,
        "media_items": media_items,
        "alt_texts": alt_texts,
        "suggested_title": _build_suggested_title(text, author_name, author_handle),
        "stats": {
            "likes": data.get("likes"),
            "views": None,
            "retweets": data.get("retweets"),
        },
        "provider": "vxtwitter",
    }


def _fetch_json_with_retries(
    client: httpx.Client,
    url: str,
    *,
    pacer: RequestPacer | None = None,
    max_retries: int = 3,
    base_delay: float = 1.0,
) -> tuple[dict[str, Any] | None, str | None]:
    last_error: str | None = None
    attempts = max(0, int(max_retries)) + 1
    for attempt in range(attempts):
        if pacer is not None:
            pacer.wait()
        try:
            resp = client.get(url)
        except httpx.HTTPError as exc:
            last_error = f"{type(exc).__name__}: {exc}"
            if attempt + 1 < attempts:
                time.sleep(_retry_delay_seconds(None, attempt, base_delay=base_delay))
                continue
            return None, last_error

        if resp.status_code in _RETRYABLE_STATUS_CODES and attempt + 1 < attempts:
            last_error = f"HTTP {resp.status_code}"
            time.sleep(_retry_delay_seconds(resp, attempt, base_delay=base_delay))
            continue

        if resp.status_code != 200:
            return None, f"HTTP {resp.status_code}"

        try:
            payload = resp.json()
        except ValueError as exc:
            return None, f"Invalid JSON response: {exc}"
        if not isinstance(payload, dict):
            return None, "Unexpected non-object JSON payload"
        return payload, None
    return None, last_error or "Request failed"


def resolve_x_post(
    url: str,
    *,
    client: httpx.Client | None = None,
    pacer: RequestPacer | None = None,
    max_retries: int = 3,
    base_delay: float = 1.0,
) -> dict[str, Any]:
    """Resolve an X/Twitter status URL via fxtwitter with vxtwitter fallback."""
    parsed = parse_x_status_url(url)
    if parsed is None:
        raise ValueError(f"Unsupported X/Twitter status URL: {url}")
    handle, tweet_id = parsed
    fx_url = f"https://api.fxtwitter.com/{handle}/status/{tweet_id}"
    vx_url = f"https://api.vxtwitter.com/{handle}/status/{tweet_id}"

    def _run(http_client: httpx.Client) -> dict[str, Any]:
        errors: list[str] = []
        fx_data, fx_err = _fetch_json_with_retries(
            http_client,
            fx_url,
            pacer=pacer,
            max_retries=max_retries,
            base_delay=base_delay,
        )
        if fx_data is not None:
            parsed_fx = _parse_fxtwitter_payload(url, handle, tweet_id, fx_data)
            if parsed_fx is not None:
                return parsed_fx
            errors.append("fxtwitter returned empty tweet payload")
        elif fx_err:
            errors.append(f"fxtwitter: {fx_err}")

        vx_data, vx_err = _fetch_json_with_retries(
            http_client,
            vx_url,
            pacer=pacer,
            max_retries=max_retries,
            base_delay=base_delay,
        )
        if vx_data is not None:
            parsed_vx = _parse_vxtwitter_payload(url, handle, tweet_id, vx_data)
            if parsed_vx is not None:
                return parsed_vx
            errors.append("vxtwitter returned empty tweet payload")
        elif vx_err:
            errors.append(f"vxtwitter: {vx_err}")

        raise RuntimeError(f"Failed to resolve X post ({'; '.join(errors)})")

    if client is not None:
        return _run(client)
    with httpx.Client(timeout=20.0, follow_redirects=True, headers=_DEFAULT_HEADERS) as owned_client:
        return _run(owned_client)


def load_existing_canonical_urls(db: Session) -> dict[str, str]:
    """Map canonical credit_url -> item id for visible InspirationItem rows."""
    rows = db.execute(
        select(InspirationItem.id, InspirationItem.credit_url).where(InspirationItem.is_hidden.is_(False))
    ).all()
    mapping: dict[str, str] = {}
    for item_id, credit_url in rows:
        canon = canonicalize_inspiration_url(credit_url)
        if canon and canon not in mapping:
            mapping[canon] = str(item_id)
    return mapping


def resolve_social_urls(
    db: Session | None,
    urls: list[str],
    *,
    concurrency: int = 2,
    request_delay_ms: int = 600,
    max_retries: int = 3,
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Batch-resolve supported social post URLs with pacing, dedup, and DB existence checks."""
    cleaned_urls = [str(u or "").strip() for u in urls if str(u or "").strip()]
    if not cleaned_urls:
        raise ValueError("urls must contain at least 1 non-empty URL")
    if len(cleaned_urls) > MAX_BATCH_ITEMS:
        raise ValueError(f"urls exceeds maximum batch size of {MAX_BATCH_ITEMS}")

    unique_entries: list[tuple[str, str]] = []
    seen_canon: set[str] = set()
    for raw_url in cleaned_urls:
        canon = canonicalize_inspiration_url(raw_url)
        if canon in seen_canon:
            continue
        seen_canon.add(canon)
        unique_entries.append((raw_url, canon))

    existing_map = load_existing_canonical_urls(db) if db is not None else {}
    pacer = RequestPacer(delay_seconds=max(0, request_delay_ms) / 1000.0)
    workers = max(1, min(int(concurrency), 4))

    def _resolve_one(http_client: httpx.Client, entry: tuple[str, str]) -> dict[str, Any]:
        raw_url, canon = entry
        if parse_x_status_url(raw_url) is None:
            existing_id = existing_map.get(canon)
            return {
                "ok": False,
                "source_url": raw_url,
                "canonical_url": canon,
                "already_saved": existing_id is not None,
                "existing_item_id": existing_id,
                "error": "Unsupported URL (currently supports X/Twitter status URLs)",
            }
        try:
            resolved = resolve_x_post(
                raw_url,
                client=http_client,
                pacer=pacer,
                max_retries=max_retries,
            )
            resolved_canon = canonicalize_inspiration_url(resolved.get("canonical_url") or canon)
            existing_id = existing_map.get(resolved_canon) or existing_map.get(canon)
            return {
                "ok": True,
                **resolved,
                "canonical_url": resolved_canon,
                "already_saved": existing_id is not None,
                "existing_item_id": existing_id,
            }
        except Exception as exc:
            existing_id = existing_map.get(canon)
            return {
                "ok": False,
                "source_url": raw_url,
                "canonical_url": canon,
                "already_saved": existing_id is not None,
                "existing_item_id": existing_id,
                "error": str(exc),
            }

    def _run_all(http_client: httpx.Client) -> list[dict[str, Any]]:
        if workers == 1 or len(unique_entries) <= 1:
            return [_resolve_one(http_client, entry) for entry in unique_entries]
        with ThreadPoolExecutor(max_workers=workers) as pool:
            return list(pool.map(lambda entry: _resolve_one(http_client, entry), unique_entries))

    if client is not None:
        results = _run_all(client)
    else:
        limits = httpx.Limits(max_connections=max(4, workers * 2), max_keepalive_connections=max(2, workers))
        with httpx.Client(timeout=20.0, follow_redirects=True, limits=limits, headers=_DEFAULT_HEADERS) as owned_client:
            results = _run_all(owned_client)

    resolved_count = sum(1 for item in results if item.get("ok"))
    existing_count = sum(1 for item in results if item.get("already_saved"))
    error_count = sum(1 for item in results if not item.get("ok"))
    return {
        "items": results,
        "summary": {
            "requested": len(cleaned_urls),
            "unique": len(unique_entries),
            "resolved_count": resolved_count,
            "existing_count": existing_count,
            "error_count": error_count,
        },
    }
