# UI/UX Audit Report — Vector Putt

**Date:** 2026-02-18
**Scope:** Gameplay UI (`src/main.ts`) and Level Editor UI (`src/editor/levelEditor.ts`)
**References:** `docs/UI_Design.md` (layout/typography), `docs/PALETTE.md` (colors)

---

## Summary Table

| ID | Severity | Type | Area | Description |
|----|----------|------|------|-------------|
| A-01 | High | Visual | Modals | Split panel identity — two competing style families |
| A-02 | Med | Visual | Buttons | Hardcoded `#666666` for disabled states bypasses palette |
| A-03 | Med | Visual | HUD | Palette `hudText` (#111111) contradicts actual HUD rendering |
| A-04 | Med | Technical | Global | `Shift+T` test overlay exposed to all users |
| A-05 | Low | Technical | Main Menu / HUD | DEV watermark gated by `isDevBuild()` — verify production gate |
| A-06 | Low | Visual | Toasts | Toast stacking lacks bounds-checking on small viewports |
| A-07 | Med | Visual | Typography | Main Menu title (32px) vs standard panel titles (24px) inconsistency |
| A-08 | Low | Visual | Summary | Metadata overlap with results panel at edge cases |
| A-09 | Med | Visual | Load Levels | Load Levels overlay uses blue theme while surrounding panels use gray |

---

## Findings

### A-01 — Split Panel Identity (High / Visual)

**Location:** `src/main.ts:8900–8903`
**Observation:** Modal overlays use a branching style based on panel type:
- **"Course" panels** (Course Creator, Course Editor): `rgba(0,0,0,0.85)` background, `#cfd2cf` gray border.
- **"Standard" modals** (Confirm, Prompt, List, DnD-List): `rgba(20,30,40,0.95)` navy background, `rgba(100,150,200,0.5)` blue border.

This creates two visually distinct modal families within the same application. The gray-border panels follow the refreshed `UI_Design.md` standard. The blue-border modals predate the refresh and were intentionally kept (per PROGRESS.md notes).

**Impact:** Users experience a jarring style shift when moving between Course Select (gray) and a Confirm dialog (blue). Violates the "Consistent UI" principle in `UI_Design.md`.

**Recommendation:** Migrate all standard modals (confirm, prompt, list, loadLevels, metadata, importReview) to the gray panel style:
```ts
// Replace the branching:
const panelBg = 'rgba(0,0,0,0.85)';
const panelBorder = '#cfd2cf';
```
Keep semantic button accents (danger red, action blue/green) for interactive elements inside the panel.

---

### A-02 — Hardcoded `#666666` for Disabled Button States (Med / Visual)

**Location:** `src/main.ts:9476,9485,9696,9812,9873,9902`
**Observation:** Six instances of `#666666` used as disabled-button border/stroke color. This value does not appear in `PALETTE.md` or `UI_Design.md`. The design system defines disabled states via "Grayed out with reduced opacity" (UI_Design.md §Button States) but provides no specific hex.

**Impact:** Inconsistent disabled appearance across overlays. Some buttons use `rgba(100,100,100,0.20)` fills while others use the flat `#666666` stroke. The lack of a canonical disabled color makes future theming/dark-mode work harder.

**Recommendation:** Define a `disabledBorder` token in `COLORS` (suggested: `rgba(207,210,207,0.4)` — the existing `lightGray` at reduced opacity) and replace all `#666666` usages:
```ts
// In COLORS:
disabledBorder: 'rgba(207,210,207,0.4)',
disabledFill: 'rgba(255,255,255,0.05)',

// Usage:
ctx.strokeStyle = canLoad ? hoverBorder : COLORS.disabledBorder;
```

---

### A-03 — HUD Text Color: Palette vs. Implementation Mismatch (Med / Visual)

**Location:** `src/main.ts:2350` (palette definition), `src/main.ts:8611` (actual render)
**Observation:** `PALETTE.md` and `COLORS.hudText` define `#111111` (dark text on mustard background). However, the HUD renders on a dark strip (`rgba(0,0,0,0.65)`) and uses `#ffffff` for all text (line 8611). The `COLORS.hudText` value is only referenced once — in the test-mode indicator reset (line 8647) — and would produce invisible dark-on-dark text if used as intended.

**Impact:** The palette documentation is misleading. Any contributor following `PALETTE.md` literally would produce unreadable HUD text.

**Recommendation:** Update `PALETTE.md` and `COLORS.hudText` to reflect the actual implementation:
```ts
hudText: '#ffffff',  // white text on dark HUD strip (rgba(0,0,0,0.65))
```
Remove the "mustard background" comment from `PALETTE.md` §Course and HUD.

---

### A-04 — Test Overlay Exposed to All Users (Med / Technical)

**Location:** `src/main.ts:10491–10525`
**Observation:** `testOverlay()` function and its `Shift+T` keydown listener are unconditionally registered. There is no `isDevBuild()` guard. Any user pressing `Shift+T` sees a "Test Overlay" confirm dialog with debug text.

**Impact:** Exposes internal debug tooling to end users. The dialog itself is harmless (it resolves on click) but creates confusion and undermines polish.

**Recommendation:** Gate behind `isDevBuild()`:
```ts
if (isDevBuild()) {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyT' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
        && !isOverlayActive() && !isTyping) {
      testOverlay();
    }
  });
}
```
Or remove entirely — the overlay system is well-tested and this diagnostic is likely no longer needed.

---

### A-05 — DEV Watermark Production Gate (Low / Technical)

**Location:** `src/main.ts:6664–6670`
**Observation:** A "DEV" badge is rendered on the Main Menu and HUD when `isDevBuild()` returns `true`. The function checks `import.meta.env.DEV`, which Vite sets to `false` for production builds. This is correctly gated.

**Impact:** Low — the gate works. However, the watermark is drawn at a fixed position (6, 4) which can overlap the HUD Menu button on narrow viewports.

**Recommendation:** Confirm `isDevBuild()` returns `false` in CI/production build output. Optionally move the badge to a non-overlapping position (e.g., bottom-left corner).

---

### A-06 — Toast Stacking Without Viewport Bounds (Low / Visual)

**Location:** `src/main.ts:8840–8858`
**Observation:** Toasts stack downward from `ty = 12` using `ty += boxH + 8` (32px per toast). With 5+ simultaneous toasts (which can happen during batch Firebase operations), the stack can extend past the bottom of the viewport on smaller screens. There is no max-visible-toasts clamp or viewport bounds check.

**Impact:** On a 600px-tall canvas with 15+ toasts, they overflow the visible area. Low practical impact because toast lifetimes are short (2200ms default), but error cascades from Firebase can trigger many toasts rapidly.

**Recommendation:** Add a max-visible cap:
```ts
const maxVisible = Math.floor((HEIGHT - 24) / (boxH + 8));
const visibleToasts = uiToasts.slice(0, maxVisible);
```

---

### A-07 — Typography Scale Inconsistency (Med / Visual)

**Location:** `src/main.ts` (Main Menu title rendering vs panel title rendering)
**Observation:** `UI_Design.md` defines panel titles as `24px` and section headers as `20px`. The Main Menu uses `32px` for the game title, which is appropriate for a hero heading. However, some admin panels also use `28px–32px` titles (e.g., Admin Menu was audited and reduced to `28px` per PROGRESS.md). The typography hierarchy is:

| Element | Expected (UI_Design.md) | Actual |
|---------|------------------------|--------|
| Panel titles | 24px | 24px ✓ |
| Section headers | 20px | 20px ✓ |
| Main Menu title | — (hero) | 32px |
| Admin Menu title | 24px | 28px (was 32px) |
| HUD text | — | 16px |
| Toast text | — | 14px |

**Impact:** The 28px Admin Menu title sits between defined scale steps. Minor inconsistency.

**Recommendation:** Either add `28px` to the type scale in `UI_Design.md` (as "Sub-hero / Section") or reduce Admin Menu title to `24px` to match other panels.

---

### A-08 — Summary Screen Metadata Overlap (Low / Visual)

**Location:** `src/main.ts` (summary rendering)
**Observation:** Per PROGRESS.md (2025-09-26): "adjusted level summary metadata spacing so the Par line no longer overlaps the results panel by dynamically shifting the content block below the metadata stack." This was fixed, but the fix uses a dynamic offset that can still produce tight spacing when course name + author + par + strokes all render at once on a 600px-tall canvas.

**Impact:** Edge-case visual overlap on minimum-height viewports with long course names. Already partially addressed.

**Recommendation:** Add `textOverflow` ellipsis-style truncation for long course titles in the summary, similar to the HUD username truncation (`ulabel.slice(0, 17) + '…'`).

---

### A-09 — Load Levels Overlay Uses Blue Theme (Med / Visual)

**Location:** `src/main.ts:8902–8903`, `src/main.ts:7625,7627` (filter buttons)
**Observation:** The Load Levels overlay (`uiOverlay.kind === 'loadLevels'`) falls into the "standard" modal branch, receiving the blue-border/navy-background style. It also uses `rgba(100,150,200,0.8)` for active filter buttons and blue selection highlights. This is deliberate per the original design but diverges from the gray-border standard that Course Select and other panels now follow.

**Impact:** Visual discontinuity between the Level Editor's "Load" dialog and the nearly identical Course Select panel that the user sees moments before entering the editor.

**Recommendation:** If A-01 is addressed (full migration to gray theme), this resolves automatically. If blue is retained for modals, at minimum ensure the Load Levels overlay matches whichever standard its sibling panels use.

---

## Already Addressed (Confirmed Fixed)

The following items were identified during the audit but confirmed as already resolved per `PROGRESS.md` and code inspection:

| Item | Status | Reference |
|------|--------|-----------|
| Course Select panel border inconsistency | ✅ Fixed | PROGRESS.md 2025-09-21 |
| User Made Levels backdrop opacity | ✅ Fixed | PROGRESS.md 2025-09-21 |
| Admin overlay border widths | ✅ Fixed | PROGRESS.md 2025-09-21 |
| Users Admin hover states | ✅ Fixed | PROGRESS.md audit findings |
| Admin Menu title font size (32→28px) | ✅ Fixed | PROGRESS.md audit findings |
| Level Management border color (#666→#cfd2cf) | ✅ Fixed | PROGRESS.md audit findings |
| All panel border stroke widths normalized to 1.5 | ✅ Fixed | PROGRESS.md global polish |
| Button sizes normalized to 28–32px range | ✅ Fixed | PROGRESS.md global polish |
| Summary metadata/par overlap | ✅ Fixed | PROGRESS.md 2025-09-26 |
| Options screen → standard panel | ✅ Fixed | PROGRESS.md tasks |
| Changelog → standard panel | ✅ Fixed | PROGRESS.md tasks |
| Pause menu → standard panel | ✅ Fixed | PROGRESS.md tasks |

---

## Recommendations Priority

### Immediate (before next release)
1. **A-04** — Gate or remove `testOverlay()` / `Shift+T` handler. Zero-effort fix with clear user-facing impact.
2. **A-03** — Update `PALETTE.md` and `COLORS.hudText` to `#ffffff`. Documentation fix only.

### Short-term (next sprint)
3. **A-01** — Unify modal panel styles to gray-border standard. Touches the overlay rendering block at ~line 8900 in `main.ts`.
4. **A-02** — Define `disabledBorder` / `disabledFill` tokens and replace hardcoded `#666666`.

### Backlog
5. **A-07** — Finalize typography scale; document 28px or collapse to 24px.
6. **A-06** — Add max-visible toasts cap.
7. **A-08** — Add title truncation in summary screen.
8. **A-05** — Verify DEV badge position on narrow viewports.

---

## Related Documents

- `docs/UI_Design.md` — Authoritative design system specification
- `docs/PALETTE.md` — Canonical color palette
- `docs/PROGRESS.md` — UI refresh tracking and completed fixes
- `docs/found_bugs.md` — Phase 4/5 bugs (includes G4-13 test overlay, event listener leaks)
- `docs/TODO.md` — Feature tracking and known issues
