# Architecture decisions

Short ADRs for choices an agent might otherwise reverse.

## ADR-001 — WindowSlotRegistry owns slot identity

**Decision**
`WindowSlotRegistry` is the single authority for which dock keys exist for
windows (`app:` vs `win:`), which stable sequence maps to which key, and
whether a key is currently docked. `slotPolicy.planAppWindows` /
`planWindowSlots` are the pure placement policy. Fluidity owns geometry only.
`DockedWindowManager` owns thumbnail flight into an existing key.

**Why**
Multi-window apps (e.g. Nautilus) flashed and jumped because
`clearSlot` removed `win:` rows on unminimize while `_syncExtraWindowSlots`
immediately re-added them. Destination choice also diverged between sync and
minimize. One planner for both paths stops that fight.

**Consequences**
- Undocking a `win:` key clears docked presentation but does not remove the
  model row while the window is still an open extra.
- Future modes (right-side strip, grouped cloud) plug in via PlacementPolicy
  (`PLACEMENT_MODE`) without rewriting minimize/sync/clear.
- Current mode is hardcoded `beside-app`.
