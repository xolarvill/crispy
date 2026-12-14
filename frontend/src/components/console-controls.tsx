import {
  cloneElement,
  Fragment,
  isValidElement,
  useId,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Button } from "./ui/button";
import { statusLabel } from "../data";
import { useI18n } from "../i18n";

export type BreadcrumbItem = {
  label: string;
  href?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
};

export function Breadcrumb({
  items,
  actions,
}: {
  items: BreadcrumbItem[];
  actions?: ReactNode;
}) {
  return (
    <div className="page-top-bar">
      <div className="breadcrumb" tabIndex={-1}>
        {items.map((item, index) => (
          <Fragment key={`${item.label}-${index}`}>
            {index > 0 && <ChevronRight size={12} />}
            {index < items.length - 1 && item.href ? (
              <a href={item.href} onClick={item.onClick}>
                {item.label}
              </a>
            ) : (
              <span>{item.label}</span>
            )}
          </Fragment>
        ))}
      </div>
      {actions ? <div className="page-top-actions">{actions}</div> : null}
    </div>
  );
}
export function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  expanded,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          aria-expanded={expanded}
        >
          <Icon size={16} />
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={6}>
          {label}
          <Tooltip.Arrow />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
export function Status({ value }: { value: string }) {
  const { locale } = useI18n();
  return (
    <span className={`status status-${value}`}>
      <span />
      {statusLabel(value, locale) || value}
    </span>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {isValidElement<{ id?: string }>(children)
        ? cloneElement(children, { id })
        : children}
    </div>
  );
}
