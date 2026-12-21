# Undoing to the saved chart clears the leave warning

The workbench should warn about an unsaved edit, not about the same chart that was already saved. The palette key was a freshly constructed object on every read, so comparing object addresses caused exact Undo to stay dirty. The check now compares the brand (including a mixed palette's member set), tier and special-color policy, plus grid dimensions and every peg. A different palette stays dirty even when the numeric indices happen to match.

On a fresh 320px and desktop workbench, the old save → edit one peg → Undo restored every original value but still triggered the leave warning. The new regression exercises the actual Save locally button and editor: the edit correctly warns, Undo clears, Redo warns, and another Undo clears without changing palette identity. Chromium, Firefox and Linux WebKit passed. It uses an in-browser beforeunload event on a disposable chart, not a real user's active page.
