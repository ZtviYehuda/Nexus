# Nexus Component Library — Master Index

**Domain:** Component Library Specifications  
**Phase:** Sprint 35 — Internal UI Library  
**Target Path:** `docs/ui/components/`

---

## Overview

Welcome to the **Nexus Component Library**. This directory contains full specification, API documentation, design guidance, accessibility requirements, and code examples for all UI components in the Nexus platform.

---

## Component Inventory & Status

| Category | Component | Spec File | Code Location | Status |
|---|---|---|---|---|
| **Actions** | Button | [button.md](button.md) | `components/ui/button.tsx` | ✅ Built |
| **Data Entry** | Input | [input.md](input.md) | `components/ui/input.tsx` | ✅ Built |
| **Data Entry** | Form Helpers | [form.md](form.md) | `components/ui/form-helper.tsx` | ✅ Built |
| **Containers** | Card | [card.md](card.md) | `components/ui/card.tsx` | ✅ Built |
| **Containers** | Dashboard Widget | [dashboard-widget.md](dashboard-widget.md) | `components/ui/dashboard-widget.tsx` | ✅ Built |
| **Data Display** | Data Table | [table.md](table.md) | `components/ui/data-table.tsx` | ✅ Built |
| **Data Display** | Badge | [badge.md](badge.md) | `components/ui/badge.tsx` | ✅ Built |
| **Data Display** | Status Badge | [status.md](status.md) | `components/ui/status-badge.tsx` | ✅ Built |
| **Overlays** | Dialog | [dialog.md](dialog.md) | `components/ui/dialog.tsx` | ✅ Built |
| **Overlays** | Drawer / Sheet | [drawer.md](drawer.md) | `components/ui/drawer.tsx` | ✅ Built |
| **Overlays** | Command Palette | [command.md](command.md) | `components/ui/command.tsx` | ✅ Built |
| **Feedback** | Notification Center | [notification.md](notification.md) | `components/ui/notification-center.tsx` | ✅ Built |
| **Feedback** | Spinner | [spinner.md](spinner.md) | `components/ui/spinner.tsx` | ✅ Built |
| **Feedback** | Skeleton | [skeleton.md](skeleton.md) | `components/ui/skeleton.tsx` | ✅ Built |
| **Feedback** | Empty State | [empty-state.md](empty-state.md) | `components/ui/states.tsx` | ✅ Built |
| **Navigation** | App Sidebar | [sidebar.md](sidebar.md) | `components/ui/app-shell/AppSidebar.tsx` | ✅ Built |
| **Navigation** | App Header | [header.md](header.md) | `components/ui/app-shell/AppHeader.tsx` | ✅ Built |
| **Navigation** | Breadcrumb | [breadcrumb.md](breadcrumb.md) | `components/ui/app-shell/AppHeader.tsx` | ✅ Built |
| **Navigation** | Tabs | [tabs.md](tabs.md) | Spec | ⚠️ Planned |
| **Data Display** | Avatar | [avatar.md](avatar.md) | Spec | ⚠️ Planned |
| **Overlays** | Tooltip | [tooltip.md](tooltip.md) | Spec | ⚠️ Planned |
| **Data Display** | Charts | [charts.md](charts.md) | Spec | ⚠️ Planned |
| **Data Display** | Calendar | [calendar.md](calendar.md) | Spec | ⚠️ Planned |
| **Data Display** | Timeline | [timeline.md](timeline.md) | Spec | ⚠️ Planned |

---

## Component Standard Document Structure

Every component specification page strictly follows the 9-point structure required by Enterprise UI Sprint 35:

1. **Purpose** — Core user purpose & usage criteria
2. **Props** — Complete TypeScript props signature & descriptions
3. **Examples** — Copy-pasteable React usage code
4. **Variants** — Visual representations & variant combinations
5. **Accessibility** — Keyboard support & ARIA compliance
6. **RTL** — RTL layout behavior & mirroring rules
7. **Theme** — Light/Dark mode token mapping
8. **Responsive** — Mobile, Tablet & Desktop adaptive behavior
9. **Best Practices** — Specific DOs and DON'Ts
