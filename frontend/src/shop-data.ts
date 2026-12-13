import { pick, type Localized, type Locale } from "./i18n";

export type Shop = {
  id: string;
  name: string;
  industry_code: string;
  store_url: string | null;
  description?: string | null;
};
export type ChannelAccount = {
  id: string;
  workspace_id?: string;
  platform: string;
  account_key: string;
  label: string;
  account_id: string | null;
  account_url: string | null;
  credential_env_vars: Record<string, string>;
  sync_settings?: Record<string, unknown>;
  attribution_rules?: Record<string, unknown>;
  status: string;
  is_primary: boolean;
  ready: boolean;
  missing_credentials: string[];
  last_verified_at?: string | null;
};
export type IntegrationConfig = {
  id: string;
  platform: string;
  config_key: string;
  label: string;
  env_var: string;
  is_required: boolean;
  is_set: boolean;
};
export const platforms: Record<
  string,
  {
    name: string;
    tokenKey: string;
    accountKey: string;
    accountLabel: Localized;
    placeholder: Localized;
  }
> = {
  shopify: {
    name: "Shopify",
    tokenKey: "access_token",
    accountKey: "store_domain",
    accountLabel: { en: "Store domain", zh: "店铺域名" },
    placeholder: { en: "store.myshopify.com", zh: "store.myshopify.com" },
  },
  meta: {
    name: "Meta Ads",
    tokenKey: "access_token",
    accountKey: "ad_account_id",
    accountLabel: { en: "Ad account ID", zh: "广告账号 ID" },
    placeholder: { en: "act_123456789", zh: "act_123456789" },
  },
  tiktok: {
    name: "TikTok",
    tokenKey: "access_token",
    accountKey: "advertiser_id",
    accountLabel: { en: "Advertiser ID", zh: "广告主 ID" },
    placeholder: { en: "Advertiser ID", zh: "广告主 ID" },
  },
  notion: {
    name: "Notion",
    tokenKey: "api_key",
    accountKey: "database_id",
    accountLabel: { en: "Database ID", zh: "数据库 ID" },
    placeholder: { en: "Database ID", zh: "数据库 ID" },
  },
};
export const envPattern = "CRISPY_API_KEY_[A-Za-z0-9_]+";
export const FIRECRAWL_OAUTH_MCP_URL = "https://mcp.firecrawl.dev/v2/mcp-oauth";
export const FIRECRAWL_CLI_INIT_CMD = "npx -y firecrawl-cli@latest init -y --browser";
export function sharedPlatformMeta(
  platform: string,
  configKey: string,
  locale: Locale,
): { name: string; fieldLabel: string } {
  if (platform === "firecrawl") {
    return {
      name: "Firecrawl",
      fieldLabel: locale === "zh" ? "API Key（可选）" : "API key (optional)",
    };
  }
  const definition = platforms[platform];
  return {
    name: definition?.name || platform,
    fieldLabel:
      definition?.accountKey === configKey
        ? pick(definition.accountLabel, locale)
        : "Token",
  };
}
export const demoShops: Shop[] = [
  {
    id: "demo-shop-1",
    name: "Atelier Studio",
    industry_code: "apparel",
    store_url: "https://atelier.example",
  },
  {
    id: "demo-shop-2",
    name: "Northline",
    industry_code: "home",
    store_url: "https://northline.example",
  },
];
export function demoConfigs(locale: Locale): IntegrationConfig[] {
  return [
    ...Object.entries(platforms).flatMap(([platform, definition]) =>
      [definition.tokenKey, definition.accountKey].map((config_key, i) => ({
        id: `${platform}-${config_key}`,
        platform,
        config_key,
        label: i === 0 ? "Token" : pick(definition.accountLabel, locale),
        env_var: `CRISPY_API_KEY_${platform.toUpperCase()}${i === 0 ? "" : "_ACCOUNT"}`,
        is_required: true,
        is_set: platform === "shopify" || platform === "meta",
      })),
    ),
    {
      id: "firecrawl-api_key",
      platform: "firecrawl",
      config_key: "api_key",
      label: "API Key (Optional)",
      env_var: "CRISPY_API_KEY_FIRECRAWL",
      is_required: false,
      is_set: false,
    },
  ];
}
export function demoAccounts(locale: Locale): Record<string, ChannelAccount[]> {
  return {
    "demo-shop-1": Object.entries(platforms).map(
      ([platform, definition], i) => ({
        id: `demo-account-${platform}`,
        workspace_id: "demo-shop-1",
        platform,
        account_key: `${platform}-main`,
        label:
          locale === "zh"
            ? `${definition.name} 主账号`
            : `${definition.name} primary`,
        account_id: [
          "atelier.myshopify.com",
          "act_123456789",
          "adv_789012",
          "db_123456",
        ][i],
        account_url: null,
        credential_env_vars: {
          [definition.tokenKey]: `CRISPY_API_KEY_${platform.toUpperCase()}`,
        },
        status: platform === "notion" ? "disabled" : "active",
        is_primary: true,
        ready: i < 2,
        missing_credentials: i < 2 ? [] : [definition.tokenKey],
      }),
    ),
    "demo-shop-2": [],
  };
}
