import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { tools, type ToolId } from "./toolCatalog";

export type ToolMenuProps = Readonly<{
  openToolId: ToolId | undefined;
}>;

/** The header menu with a link to every tool. */
export function ToolMenu({ openToolId }: ToolMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function closeFromOutside(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    // Listens on the page because Safari does not focus a clicked button.
    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        buttonRef.current?.focus();
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  function onKeyDown(event: KeyboardEvent) {
    const isArrow = event.key === "ArrowDown" || event.key === "ArrowUp";

    if (!isArrow && (!isOpen || !["Home", "End"].includes(event.key))) {
      return;
    }

    event.preventDefault();

    if (!isOpen) {
      flushSync(() => setIsOpen(true));
    }

    const links = Array.from(menuRef.current?.querySelectorAll("a") ?? []);
    const current = links.findIndex((link) => link === document.activeElement);
    let next = current + 1;

    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = links.length - 1;
    } else if (event.key === "ArrowUp") {
      next = current < 1 ? links.length - 1 : current - 1;
    }

    links[next % links.length]?.focus();
  }

  return (
    <nav
      aria-label="PDF tools"
      className="tool-menu"
      onBlur={(event) => {
        if (
          event.relatedTarget !== null &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setIsOpen(false);
        }
      }}
      onKeyDown={onKeyDown}
      ref={menuRef}
    >
      <button
        aria-controls="tool-menu-list"
        aria-expanded={isOpen}
        className="tool-menu__button"
        onClick={() => setIsOpen(!isOpen)}
        ref={buttonRef}
        type="button"
      >
        More Tools
      </button>
      <ul className="tool-menu__list" hidden={!isOpen} id="tool-menu-list">
        {tools.map((tool) => (
          <li key={tool.id}>
            <a
              aria-current={openToolId === tool.id ? "page" : undefined}
              href={`#${tool.id}`}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) {
                  return;
                }

                // Following a link to the open tool would only drop the focus.
                if (openToolId === tool.id) {
                  event.preventDefault();
                }

                // Closing hides this link, so focus must not be left on it.
                buttonRef.current?.focus();
                setIsOpen(false);
              }}
            >
              {tool.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
