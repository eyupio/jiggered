# Energy planning and symptom diary release rehearsal

Stage 8 of the [implementation handoff](energy-and-symptom-handoff.md) covers
upgrade, restore, offline replay and the two entry journeys. Use the
[fictional week](../web/fictional-week.json) for every check. See the
[release notes](energy-and-symptom-release-notes.md) and the
[contribution guide](../CONTRIBUTING.md#propose-a-symptom-shortcut).

## Repeat the compatibility rehearsal

1. Build tag `v1.0` and the candidate revision from separate checkouts. Start
   v1.0 on a disposable database. Sign in, seed the fixture's Day and legacy
   Episode, then save an Account JSON export.
2. Stop v1.0 and start the candidate against the same database. Confirm that
   the Account still signs in and its export matches. With both apps stopped,
   check SQLite integrity and schema version. Open **a copy** of the
   pre-upgrade snapshot with v1.0 and verify it returns the original export.
3. Start the candidate on a separate database. Preview importing the v1.0
   export in overwrite mode. Compare before and after the preview, then confirm
   the restore and compare again to the original export.
4. Run `make check` and `make browser`. The fictional week walks an Account
   through both shortcut groups, an approximate onset, recovery, and a restore.
   Its post-restore step edits that same Episode offline, checks that the
   server still has its previous values, then reconnects and verifies that the
   edit reached the existing Episode exactly once. The public demo scenario
   verifies that demo changes leave the Account and its queue intact.

## Observed trials to run

| Participant                     | Give them this task                                                                                                   | Watch for                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Existing planner                | Keep the work call and move only Thursday's food shop.                                                                | Can they explain what is reserved and what counts as energy used? Can they find the new projection and Undo? |
| Newcomer interested in migraine | Use shortcuts to record light sensitivity and trouble finding words, then prepare a summary with a note left private. | Can they describe what the summary includes before sharing it? Do counts and gaps make sense?                |
| Newcomer interested in FND      | Record a change in walking from usual without guessing an onset. Reopen it later and record recovery.                 | Does the wording fit their experience? Can they tell a queued save from a synced save?                       |

Use invented scenarios and allow people to stop or skip. Record the device,
assistive technology, task outcome and fix or follow-up, without collecting
personal symptom records. Chromium keyboard and touch emulation do not replace
a physical-device or screen-reader check. Record the participant's feedback
separately from findings in the automated walkthrough.

## Candidate rehearsal evidence

- A real v1.0 binary built from tag commit `bded4b7` created the seeded database.
  The integrated Stage 7 tree upgraded SQLite from schema 5 to 6 and preserved
  the two fictional records exactly. SQLite integrity checks passed. The
  pre-upgrade snapshot reopened in v1.0 and returned the same export.
- The Account JSON restore reproduced both records in a separate database.
  The preview left the destination unchanged until confirmation.
- Chromium 159 exercised 390px dark touch, 320px dark touch with 200% text,
  and 1440px light desktop with keyboard input. The demo kept its primary
  targets at least 44px high in those checks. Keyboard focus reached the
  move confirmation, and Chromium exposed its projection as an accessible
  description. Switching journeys moved focus to the new heading, and reset
  announced its result through the status region. Sampled control label
  contrast was at least 7.75:1 in light mode and 8.13:1 in dark mode.
- The fictional week used both shortcut groups, then disabled one after
  restore and verified that historical wording and recovery remained. It
  replayed a queued impact edit into the restored Episode once, preserving
  the other record and fields.

### Findings and disposition

| Finding                                                                              | Disposition                                                                                                             |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Extra details in the phone appointment preview wrapped under the label.              | Aligned them with the value. The phone fixture checks the impact paragraph's column.                                    |
| Both Thursday and Friday contain a food shop, which makes “move the shop” ambiguous. | Named Thursday's food shop in the confirmation. The demo test verifies that the existing Friday occurrence stays.       |
| CSV guidance competes with appointment controls in the sharing panel.                | Keep the explanation of the separate formats and ask participants whether its placement distracts them from previewing. |

The browser exercises were simulated. Separate design and browser assessments
ran in Codex because a Claude Opus runner was unavailable. Observed trials
with an existing planner and newcomers, plus physical-device and
screen-reader checks, are still open.
