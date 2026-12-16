# Dashboard widgets

All dashboard cards are built from `src/components/dashboard/DashboardCard.tsx`.

| Piece | Use |
|---|---|
| `DashboardCard` | The surface. `bare` removes it (compact previews in the report hub). |
| `DashboardCardHeader` | Title, subtitle, active filters (`tags`) and controls. No divider, no icon chip. |
| `BarRow` | One labelled horizontal bar: unit comparison, age groups. |
| `SegmentedControl` | 2-3 exclusive view options. |
| `DashboardEmpty` / `DashboardLoading` | Empty and loading states. |
| `dashboardStyles` | Icon button, text button, big figure, focus ring. |

## Rules

- **Color:** data uses the user's accent (`var(--primary)`), never a fixed hex. Emphasis is the same hue: the day in focus is solid, the others are at 35% opacity.
- **Status colors** come from the database and appear only where the data *is* a status (status chart, details table), always next to the status name.
- **Warnings** (amber/red) always come with an icon. An empty unit (0 people) is neutral, not "0%" in red.
- **Type:** built for 100% zoom on a desktop screen. Figure `text-xl` (donut center `text-2xl`), title `text-sm` semibold, body `text-[13px]`, secondary text `text-xs`. No `font-black`.
- **Headline numbers** (`StatCards`): four compact cards, icon + label + value + short context. No large tiles.
- **Missing data:** a day nobody reported on is `percentage: null` from the API. It is drawn empty and left out of the average, never shown as 0% or estimated.
- **Selection:** tint with `bg-primary/[0.08]` and dim the other rows.
- **Layout:** `xl` is three columns (trend takes two), `md` two, mobile one. Cards have 16px gaps and 20px padding from `sm` up; rows are at least 28% of the screen height and grow with their content, so a long list scrolls the page instead of being squeezed.
- **Actions:** reports, unit event and broadcast are separate buttons next to the filter; icon only between `sm` and `lg`.
- Controls that should not appear in exported images get the `no-export` class.

## Phones

- `MobileTabBar` is the main navigation below `lg`: four destinations and "עוד" (the side menu). It is in the layout flow, so pages must not add their own `fixed bottom-0` navigation; page tabs go at the top (`PageTabs`, scrolls sideways).
- Employee details hide the tab bar because they have their own action bar.
- Controls inside cards are 36px on phones and 28px on desktop.
