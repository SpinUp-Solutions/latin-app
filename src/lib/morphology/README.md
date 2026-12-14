# Morphology

A teacher selects table cells and questions. A student identifies a **word form**, which can have several readings. Each **required slot** is one answer the exercise asks for. Its preferred reading and its alternatives are complete ways to satisfy the same slot. A reading from an unselected cell is optional.

For example, when the nominative and accusative singular cells of *fās* are selected, the invariant reading and the two selected case–number readings satisfy one slot. Flattening these into three required answers would change the grade.

## Where to change a rule

- **Authoring.** `src/config/paradigmDefinitions.ts` defines each paradigm’s table, default questions, authorable questions and filters. `compatibility.ts` and `verb-forms.ts` determine which questions a particular cell can answer. `configuration.ts` reports incompatible selections. Draft and activation checks intentionally have different requirements.
- **Generation.** The server collector chooses and parses the surface form, then passes the source paradigm’s questions to `prepareMorphologyAnswerKey`. Both eligibility and item generation use that key. Change reading equivalence, optional readings or indeclinable handling in `prepare.ts`. Sampling quotas, pool rotation and Firestore reads belong to the collector.
- **Answers.** Add a spelling under its question and value in `answer-spellings.ts`. Change response-format selection in `response-format.ts`, question construction and ordinary-step narrowing in `items.ts`, and credit or practice validation in `scoring.ts`. Match one coherent reading per slot. Each word occurrence has equal weight.
- **Delivery.** `answer-key.ts` maps slots to the existing frozen fields. The admin preview uses resolved items. Live tests receive an allowlisted prompt. Submitted review and PDF use the saved results and display contract.

## Response formats

For *rosae* with genitive singular and nominative plural selected, and dative singular unselected:

| Teacher setting | What the student does | Full credit |
| --- | --- | --- |
| Step-by-step (typed) | Type one answer at a time. | Follow one consistent reading, including an unselected one. Each correct step narrows the next. |
| Step-by-step → Require all selected readings | Type `gen; nom`, then `sg; pl`. | Give exactly the required number at each step. Each position must follow a different required reading across steps. |
| Dropdown entries (stored as `single-field`) | Choose Genitive + Singular in one entry and Nominative + Plural in another. | Cover every required reading in any order. An additional Dative + Singular is valid but does not replace either required entry. |

Dropdown grading pairs whole guesses to slots for the best partial credit. An extra wrong guess lowers the mark; a complete optional guess avoids that penalty and can earn credit for overlapping fields. Practice asks students to finish the required number of distinct entries before checking. Tests still accept partial entries. `evaluateReadings` provides both the mark and the matches shown when practice is configured to reveal the answer. No answer key is needed to show the required count or check completeness.

`tests/morphologyDeliveryMatrix.test.ts` and `tests/e2e/morphology-formats.spec.ts` exercise all five paradigms and all five verb form kinds in each response format. `tests/indeclinableDeclension.test.ts` and `tests/generatedFormPartialCredit.test.ts` cover ambiguous readings and exact marks.

`entries.ts` opens the same draft for the player and section review. Dropdown options depend on the field and the part of speech. An invariant choice fills case, number and declension together, plus gender for adjectives. Noun gender and adjective degree remain independent. Choosing “Indecl. + form” permits a concrete case and number when the word’s lexical declension is indeclinable.

Each nonempty entry is saved in field order using the existing answer-string contract. A blank field retains its position. Adding an empty entry does not add a guess. Older frozen prompts and readings outside the dropdown vocabulary retain text entry so they can be answered and graded as originally delivered.
