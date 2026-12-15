# Morphology

Each occurrence of a word is worth one equal share of the exercise. A **reading** is one combination of the requested fields. A teacher selects cells, but several cells can represent the same reading.

## Answer keys

- `invariant.ts` defines the linked fields. For an invariant form, only **Indeclinable** answers case, number and declension, plus gender for adjectives. Noun gender and adjective degree remain separate questions. For example, *fās* in the nominative and accusative singular cells has one answer. Neither concrete reading earns case or number credit.
- Apply this rule to both selected and unselected cells before deduplication in `prepare.ts`. Preserve genuinely inflected forms such as *nihilī*, *mīlia* and comparative *nēquior*. In simultaneous fields, “Indeclinable (specify form)” lets students identify the lexical declension of a declined form without locking its other fields.
- `answer-key.ts` uses the resolved item fields directly. Older frozen keys can include alternative readings for a single required answer. Honor those keys when resuming an existing attempt. Submitted results retain their saved marks.

## Keyboard entry

Students can click an option or type a name or abbreviation such as `gen`, `sg` or `pl`. The search runs against the same menu for every answer key. Only a selected option is saved. Escape cancels the search and Backspace clears a selection.

Enter accepts the highlighted option and advances through editable fields in reading order, skipping locked fields. It returns to earlier gaps before stopping on the final field. Shift+Enter adds another reading at the end in multi-entry modes. Only an explicit press of Check grades a practice answer or records a test response, including in the legacy text editor. Section review saves edits without checking. Neither shortcut submits a test.

## Grading

For *rosae*, assume the teacher selected genitive singular and nominative plural. Dative singular is a valid unselected reading.

| Mode | Full credit | Partial credit |
| --- | --- | --- |
| Step-by-step | Follow one consistent reading, including dative singular. Each correct step narrows the next. | Correct steps earn equal credit. Genitive then plural earns 50%. |
| Require all selected forms | Match each required reading once. Students choose their order and keep it across steps. Repeat a shared value in each applicable row. | Each correct field earns its share. One complete reading earns 50%. Two correct cases and one correctly paired number earn 75%. |
| All fields together | Cover the required readings in any order. An additional dative singular is valid. | Match complete rows for the highest total field credit. Duplicates count once. Extra wrong guesses reduce credit proportionally. |

### Require All

1. Count filled answers separately at each step. An extra answer, even a repeat, gives **zero for that step**. Other steps remain eligible. Three cases and two correct numbers earn 50%. Three cases and three numbers earn zero.
2. Keep the student's positions. Clearing a linked entry leaves a gap. A completely blank row contributes no guess. Never shift a remaining number to a different case.
3. Pair each row with at most one required reading, maximizing correct fields. Break ties in favor of earlier steps. Use that pairing for review and PDF feedback.
4. In practice, advance only when all steps so far are correct. Tests accept partial responses.

## Where to extend the rules

| Concern | Code |
| --- | --- |
| Teacher configuration | `src/config/paradigmDefinitions.ts`, `compatibility.ts`, `verb-forms.ts` and `configuration.ts` define supported questions and checks for draft and activation. |
| Resolution | The server collector handles sampling, pool rotation and reads. `prepareMorphologyAnswerKey` is shared by eligibility and item generation. `items.ts` creates questions and narrows ordinary steps. |
| Input | `entries.ts` reconstructs the student's rows for the player and section review. `response-format.ts` identifies the mode and preserves gaps. Add spellings in `answer-spellings.ts`. |
| Scoring | `scoring.ts` weights words and scores ordinary steps and simultaneous entries. `require-all.ts` shares one evaluation between practice and tests. Both multi-reading formats use `pairing.ts`. |
| Feedback | `review-display.ts` formats accepted readings. The submitted snapshot drives both browser and PDF feedback. The teacher preview uses resolved items. |

Live tests never expose the key or expected count. Derive controls and Check availability from the prompt and the student's selections. Keep the original text editor for old prompts and responses that cannot be represented losslessly.

Run `tests/morphologyDeliveryMatrix.test.ts` for independent scoring comparisons, `tests/morphologyEntriesUI.test.tsx` for row editing and focus, and both morphology browser specs for submission, review, PDF export and teacher preview.
