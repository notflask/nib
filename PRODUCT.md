# Product

<!-- impeccable:product-schema 1 -->

## Platform

desktop (native app; macOS first, Windows later. Not web, not iOS/Android.)

## Stack

Rust, cross-platform UI toolkit (user decision: no JS/TS; Swift rejected because Windows port planned). Chosen: Slint + winit backend + `window-vibrancy` for macOS vibrancy. Delegated pick, reason: GPUI needs full Xcode (Metal shader compile), Xcode absent; Slint builds with CLT only. Slint tokens live in one `global Theme`.

## Users

Developers and power users who keep notes as local Markdown files in a folder. Long daily sessions, keyboard-first, many notes, linking between notes.

## Product Purpose

Local-first Markdown note-taking app, Obsidian analog, but fast (native Rust) and far calmer and better looking. Success: user forgets the UI, only the writing remains.

## Positioning

Obsidian power (plain files, wikilinks, backlinks, fast search) with Inkdrop-level restraint and native macOS translucency. Neighbours that are Electron/JS cannot match startup and scroll speed.

## Operating Context

Plain `.md` files in a vault folder. Three-pane layout: notebooks/sidebar, note list, editor (reference: Inkdrop). Used on macOS desktop, light and dark system appearance.

## Capabilities and Constraints

- Design system first: all colour, type, spacing, radius, motion tokens in one place; components consume tokens only. Changing a token restyles the whole app.
- Translucent window (macOS vibrancy) for sidebar.
- No "AI-looking" micro-labels, tooltips clutter, emoji icons or decorative captions on tools and buttons. Icons drawn as clean vector strokes.
- Undecided: sync, plugins, graph view, Windows renderer details.

## Brand Commitments

Reference (not copy): Inkdrop (inkdrop.app). Minimalistic, great design, transparent surfaces. App name undecided (working name "Ink Note"-style placeholder avoided; use "Notes" until named).

## Evidence on Hand

Reference screenshots of the Inkdrop web demo, captured to `reference/inkdrop/` (if capture succeeds). No real user content, no testimonials.

## Product Principles

1. Content is the interface: chrome recedes, text leads.
2. One token system governs everything.
3. Fast is a design feature: no spinners for local work.
4. Keyboard first, mouse graceful.
5. Quiet beauty: restraint, few accents, real materials (translucency), no decoration.

## Accessibility & Inclusion

Text contrast at least WCAG AA in both appearances, including over vibrancy. Visible focus ring. Respect reduced motion.
