# UX-011 — Protective refusals

**Design for owner review.** The owner selected [UX-011](../FEATURE_BACKLOG.md#ux-011-override-a-protective-refusal)
for 1.7.2. No override is implemented. The following inventory describes 1.7.1.

## A. A specific alternative appears feasible

### Split PDF and Organize Pages

[PageCopier.assertSeparable](../../packages/pdf/src/extractPages.ts) refuses with
`inseparable-pages` when an object meets all three conditions:

1. A kept page or a drawing being copied might use it.
2. An excluded page uses it or might use it.
3. No kept page certainly uses it.

The check is per output. A page in another Split file is excluded from this one.
Organize uses this path only for deletion. Ambiguous images, patterns, conflicting
viewer interpretations and unreadable streams can all cause uncertainty even
when the document opens.

[ResourceTrace](../../packages/pdf/src/resourceUse.ts) already puts possible uses
in the lists for copying. For unreadable content this can include every resource
in the relevant lists. Dropping uncertain resources could damage a kept page.
On explicit retry, keep the possible uses instead. Information from excluded
pages could then be recovered. A damaged page may still display incorrectly.

Pass a single-use choice through [Split](../../packages/pdf/src/index.ts) or the
[Organize worker](../../apps/web/src/organize/organizeWorker.ts) and
[deletion path](../../packages/pdf/src/organize.ts) to the existing copier.
Evaluate the conflict as usual. Only at that decision allow copying the existing
lists to continue. Preserve page selection, order, rotation, links, annotation
filtering, resource analysis, layer settings, loss notices and all validation.
Never switch to unrestricted page copying or in-place deletion.

Split processes ranges concurrently. Its first rejection cannot establish which
other outputs are affected. Ask once for the exact ordered batch including the ZIP.
Limit the exception to that conflict in each output. Release results only if the
whole batch succeeds. Any other error still blocks delivery.

**Split warning**

> A file may contain information from pages outside its range. Someone could
> recover it even if it isn't visible. This risk applies to every file in this
> split, including copies in the ZIP. Cancel if those pages must stay private.

**Organize warning**

> Information from deleted pages may remain in the new PDF. Someone could
> recover it even if the pages are gone. Cancel if you need that information
> removed. The preview cannot tell you what can be recovered.

### Merge PDF with alternative layer configurations

[mergeLayerSettings](../../packages/pdf/src/mergeLayers.ts) passes through a
single source's settings. With two or more sources contributing settings, any
nonempty copied `/Configs` list triggers `incompatible-layers` with reason
`alternatives`. A viewer can use an alternative instead of the default.
[Layer tests](../../packages/pdf/src/layers.test.ts) demonstrate both directions
of visibility change.

Only if **all default intents agree**, a retry could combine the defaults as
today and omit alternatives from the merged settings. Keep layer references,
hidden sets, order, usage rules, locks and groups. Preserve the ordered pages.
Never remove all settings or flatten pages.

The alternatives check runs first and identifies only one pair. Before offering
the choice, check intent compatibility across every contributing source and name
all sources losing alternatives. Repeat the check on retry. Defer this option
until the owner has reviewed screen and print comparisons.

**Merge warning**

> The merged PDF would use default layer settings only. Other viewing choices
> would be lost. Hidden content may appear, and visible content may disappear
> on screen or in print. Hidden information stays in the file. Cancel if you
> need the same visibility as in the originals.

## B. No meaningful output for the current request

- No valid selection, missing or empty bytes, an unsupported encrypted PDF,
  failed parsing or an unreadable source. A successful preview alone does not
  establish that the writer can process it.
- Invalid ranges, intervals, positions or turns, repeated Organize page numbers,
  no split choice, all pages excluded or no kept Merge inputs. Correct the
  request. Repeated Split ranges remain valid.
- Worker, memory or serialization failure, unexpected output count or ZIP32
  limits. Individual PDFs remain available when only ZIP creation fails.
- Cancelled, replaced or incomplete work has no current result to authorize.

See the [adapter](../../packages/pdf/src/index.ts), [Organize checks](../../packages/pdf/src/organize.ts),
[Split planner](../../apps/web/src/splitWorkflow.ts), [ZIP limits](../../apps/web/src/splitZip.ts)
and [selection guards](../../apps/web/src/carriedFiles.ts).

## C. No defensible exception established

- **Different layer intents.** The effective default `/Intent` sets differ after
  resolving references and ignoring order and duplicates. Missing means `/View`.
  This can coexist with alternatives. Choosing the first intent, the union or
  the intersection could change which layers are honored. Reordering files must
  not decide visibility. Require evidence across viewers, print and export
  before considering a rule. Keep refusing.
- **Page identity.** Organize rejects conflicting workspace, preview or writer
  page counts. A file based on one interpretation could alter the wrong pages.
  Require a consistent source. Without a usable preview Organize has no verified
  visual arrangement. A different selection workflow would be separate work.
- **File identification.** A mislabeled PDF might be valid. Extension, MIME and
  header gates would need separate recognition work. Do not bypass them.

Discovery suggestions about minimum pages or files are workflow guidance.
Split already permits typed ranges and intervals without pictures. Merge can
continue without covers. Unreadable metadata fields, shared metadata values,
signature invalidation and Organize loss notices are existing limitations of
available operations. Redaction remains unavailable.

## One decision for one operation

1. Try the safe operation first. Preserve the structured error code, and Merge
   reason and source positions, before formatting any message. Never offer an
   exception from generic failure text. Expose no results yet.
2. Offer **Review risk** beside the refusal. Show a labelled dialog with focus on
   **Cancel**. Summarize the exact inputs and ranges, deletion and arrangement,
   or Merge order. Distinguish same-named files by position and identifying
   details. Say that a correct appearance cannot establish confidentiality or
   completeness.
3. Require an unchecked acknowledgement of the consequence followed by **Create
   split files anyway**, **Create PDF anyway** or **Merge using defaults**.
   Escape or dismissal cancels. Restore focus. Ordinary Create always starts safe.
4. Bind the choice to the reason, source identities and exact request revision.
   Check synchronously on confirmation and before publishing. Consume it once
   before retry. Invalidate on selection changes, pending additions, edits, mode
   changes, undo, redo, reset, clear, navigation or another attempt, even if an
   edit is reversed. Discard stale completions. A failed retry needs a new decision.
5. Reuse the same held bytes for Split and Merge. Organize rereads a File in
   another worker. Compare the refused and retried bytes, for example via an
   ephemeral local digest. If equality cannot be established, stop and require
   a fresh safe attempt. Name, size and page count are insufficient. Discard
   comparison data with the request.
6. Keep a warning with affected results and ZIP actions. Announce the limitation
   with success. Keep user-chosen Open and Download. No automatic download,
   remembered consent, global switch, logging, persistence or new requests.
   Originals stay unchanged.

## Approval and evidence needed

Decide on the retention tradeoff, a single decision for the whole Split batch,
and separate deferral of Merge. Before shipping, distinguish default behavior
and confirmed exceptions in the tools, [privacy model](../../PRIVACY.md) and
[threat model](../security/threat-model.md). Require independent review.

- Keep default refusal tests. Cover nested drawings, separate and shared lists,
  patterns, ambiguous images, unreadable streams and certain shared uses. Check
  decompressed markers and rendered kept pages, order and rotation. Verify
  unrelated excluded content is still filtered. Exercise multiple conflicts,
  repeated ranges, mixed failures, atomic results and exact ZIP entries.
- Check single layered sources, empty and nonempty alternatives, equivalent and
  different intents, mixed reasons and reordered inputs. Compare independent
  viewers and printing before enabling Merge.
- In Chromium and WebKit test cancel, keyboard focus, small screens, double
  confirmation, edits during review and retry, same-name replacements, changed
  bytes with equal page counts, reset, clear, navigation, failed workers, result
  warnings and URL revocation. Check offline production behavior, requests and
  storage. Review warnings with a screen reader.
