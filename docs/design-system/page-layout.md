# Page Layout

Source: `frontend - NEW/src/components/layout/PageLayout.tsx`

Every page rendered inside `MainLayout` uses the same skeleton so that navigating between
pages never shifts the content.

## Rules

1. **No page-level top or horizontal padding.** `MainLayout`'s `<main>` already provides it.
   The page title lives in the top bar, so pages must not reserve space for their own header.
2. **The toolbar is always the first row** (`PageToolbar`, height 36px / `h-9`):
   - **Right side (RTL start):** search, then the filter button (`PageToolbarStart`, `ToolbarSearch`, `ToolbarFilterButton`).
   - **Left side (RTL end):** page actions (`PageToolbarEnd`). The main action uses `pageStyles.primaryButton`; the rest use `pageStyles.button`.
3. **Tabs** are centered horizontally and always use `PageTabs` + `PageTab`, which look like the toolbar buttons (see `buttons.md`). Don't use underline tabs or custom tab styles.
4. Spacing between blocks is `gap-4`. Use `pageStyles.root` on the page's root element.

## Example

```tsx
<div className={pageStyles.root}>
  <PageToolbar>
    <PageToolbarStart>
      <ToolbarSearch value={q} onChange={setQ} placeholder="חיפוש..." />
      <ToolbarFilterButton onClick={openFilters} count={activeFilters} onReset={reset} />
    </PageToolbarStart>
    <PageToolbarEnd>
      <Button variant="outline" className={pageStyles.button}>ייצוא</Button>
      <Button className={pageStyles.primaryButton}>הוספה</Button>
    </PageToolbarEnd>
  </PageToolbar>
  {/* content */}
</div>
```
