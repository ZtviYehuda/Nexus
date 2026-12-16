# Buttons and tabs

One look for the whole app. The definitions live in `components/ui/button.tsx`
and in `pageStyles` (`components/layout/PageLayout.tsx`).

## Buttons

- Always use `<Button>` and choose a `variant`: `default` (main action),
  `outline` (other actions), `ghost` (cancel, icons), `destructive` (delete).
- Do not set corner radius, font weight, text size, shadow, gradient or scale
  on a single screen. `index.css` also blocks shadows on every button and tab.
- WhatsApp actions are the only other colour: `bg-emerald-600`.

| Where | Height |
|---|---|
| Page toolbar | 36px (default) |
| Main action of a form or dialog | 40px (`h-10`) |
| Table row, card header | 32px or 28px (`size="sm"`, `h-7`) |
| Sign in and password reset | 48px (`h-12 text-sm`), to match the large inputs |

Buttons that stack on phones use `w-full sm:flex-1`, not `flex-1`, which
squashes their height in a column.

## Tabs

Tabs look like the toolbar buttons: separate outlined buttons, 36px high, with
a coloured icon. The selected tab is tinted with the accent colour (the same
look as an active filter button).

Use `pageStyles.tabs`, `tab`, `tabActive` and `tabInactive`, the `Tabs`
component, or `SegmentedControl` inside a dashboard card. No grey container
around the group, no underlines.
