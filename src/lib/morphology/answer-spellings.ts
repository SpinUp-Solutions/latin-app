import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import {
  CaseSchema,
  GenderSchema,
  NumberSchema,
  NounDeclensionSchema,
  AdjectiveDeclensionSchema,
  VerbConjugationSchema,
  DegreeSchema,
  VoiceSchema,
  PersonSchema,
  PronounTypeSchema,
  PronounPersonSchema,
} from '@/shared/types/vocabulary/schemas';

function generateMasculineFeminineVariants(): string[] {
  const mascForms = ['masculine', 'masc.', 'masc', 'm'];
  const femForms = ['feminine', 'fem.', 'fem', 'f'];
  const separators = [',', ', ', '/', '-', ' '];
  const label = 'm/f';

  const variants: string[] = [
    ...mascForms,
    ...femForms,
    'masculine-feminine',
    'masculine/feminine',
    'm./f.',
    'mf',
    'fm',
  ];

  for (const sep of separators) {
    for (const masc of mascForms) {
      for (const fem of femForms) {
        variants.push(`${masc}${sep}${fem}`);
        variants.push(`${fem}${sep}${masc}`);
      }
    }
  }

  return [...new Set(variants.filter(variant => variant !== label)), label];
}

const NUMBER_NAMES: Record<string, string[]> = {
  '1': ['1st', 'first', '1'],
  '2': ['2nd', 'second', '2'],
  '3': ['3rd', 'third', '3'],
  '4': ['4th', 'fourth', '4'],
  '5': ['5th', 'fifth', '5'],
};

const numberNames = (number: string) => NUMBER_NAMES[number] ?? [number];

const INDECLINABLE_FORM_VARIANTS = ['indecl.', 'indecl', 'indec.', 'indec', 'ind.', 'ind', 'indeclinable'];
const INDECLINABLE_DECLENSION_VARIANTS = ['indeclinable declension', ...INDECLINABLE_FORM_VARIANTS];

/** Every name with and without the noun ("3rd declension", "3rd decl.", "3rd"), ending on the bare names. */
const withNoun = (names: string[], ...nouns: string[]) => [
  ...nouns.flatMap(noun => names.map(name => `${name} ${noun}`)),
  ...names,
];

type VariantMap = Record<string, string[]>;

/**
 * Accepted spellings for each value of each question. The last spelling is the label shown in
 * answer keys. Questions are kept apart so that values sharing a name, such as the third
 * declension and the third conjugation, do not share spellings.
 */
const createVariantMap = (): Record<FormIdentificationStep, VariantMap> => {
  const abbreviated = (values: readonly string[], abbreviations: Record<string, string>): VariantMap =>
    Object.fromEntries(
      values.map(value => {
        const abbreviation = abbreviations[value];
        return [value, abbreviation ? [value, `${abbreviation}.`, abbreviation] : [value]];
      })
    );

  const person: VariantMap = {
    '1st': ['1st', 'first', '1', '1st person', 'first person'],
    '2nd': ['2nd', 'second', '2', '2nd person', 'second person'],
    '3rd': ['3rd', 'third', '3', '3rd person', 'third person'],
  } satisfies Record<(typeof PronounPersonSchema.options)[number], string[]>;
  const verbPersons: Record<(typeof PersonSchema.options)[number], string[]> = {
    first: ['first', '1st', '1'],
    second: ['second', '2nd', '2'],
    third: ['third', '3rd', '3'],
  };
  PersonSchema.options.forEach(value => {
    person[value] = verbPersons[value];
    person[`${value} person`] = verbPersons[value].map(name => `${name} person`);
  });

  const declension: VariantMap = {};
  NounDeclensionSchema.options.forEach(value => {
    if (value === 'indeclinable') {
      declension[value] = INDECLINABLE_DECLENSION_VARIANTS;
      return;
    }
    const names = numberNames(value.replace('-istem', ''));
    declension[value] = withNoun(names, 'declension', 'decl.');
    if (value.endsWith('-istem')) {
      declension[value].push(...names.flatMap(name => [`${name}-istem`, `${name} i-stem`, `${name} istem`]));
    }
  });
  AdjectiveDeclensionSchema.options.forEach(value => {
    if (value === 'indeclinable') {
      declension[value] = INDECLINABLE_DECLENSION_VARIANTS;
      return;
    }
    const [first, second] = value.split('-');
    if (!second) {
      declension[value] = withNoun(numberNames(first), 'declension', 'decl.');
      return;
    }
    const seconds = numberNames(second);
    const names = numberNames(first).flatMap((name, index) => [
      `${name}/${seconds[index]}`,
      `${name} and ${seconds[index]}`,
      `${name}-${seconds[index]}`,
    ]);
    declension[value] = withNoun(['2-1-2', ...names], 'declension', 'decl.');
  });

  const conjugation: VariantMap = {};
  VerbConjugationSchema.options.forEach(value => {
    if (value === 'irregular') {
      conjugation[value] = ['irregular conjugation', 'irregular', 'irr.', 'irr'];
      return;
    }
    const names = numberNames(value.replace('io', ''));
    conjugation[value] = withNoun(names, 'conjugation');
    if (value.endsWith('io')) {
      conjugation[value].push(...names.flatMap(name => [`${name} io`, `${name}-io`]), value);
    }
  });

  const nonFiniteVerbForms: VariantMap = {
    infinitive: ['infinitive', 'inf.', 'inf'],
    participle: ['participle', 'part.', 'part'],
    gerund: ['gerund', 'ger.', 'ger'],
    supine: ['supine', 'sup.', 'sup'],
  };

  return {
    case: {
      ...abbreviated(CaseSchema.options, {
        nominative: 'nom',
        genitive: 'gen',
        dative: 'dat',
        accusative: 'acc',
        ablative: 'abl',
        locative: 'loc',
        vocative: 'voc',
      }),
      indeclinable: INDECLINABLE_FORM_VARIANTS,
    },
    number: {
      singular: ['singular', 'sg', 'sing', 's'],
      plural: ['plural', 'pl', 'plur', 'p'],
      indeclinable: INDECLINABLE_FORM_VARIANTS,
    } satisfies Record<(typeof NumberSchema.options)[number] | 'indeclinable', string[]>,
    gender: {
      masculine: ['masculine', 'masc.', 'masc', 'm'],
      feminine: ['feminine', 'fem.', 'fem', 'f'],
      neuter: ['neuter', 'neut.', 'neut', 'n'],
      'masculine-feminine': generateMasculineFeminineVariants(),
      indeclinable: INDECLINABLE_FORM_VARIANTS,
    } satisfies Record<(typeof GenderSchema.options)[number] | 'indeclinable', string[]>,
    voice: {
      active: ['active', 'act.', 'act', 'a'],
      passive: ['passive', 'pass.', 'pass'],
    } satisfies Record<(typeof VoiceSchema.options)[number], string[]>,
    person,
    degree: abbreviated(DegreeSchema.options, {
      positive: 'pos',
      comparative: 'comp',
      superlative: 'superl',
    }),
    tense: {
      present: ['present', 'pres.', 'pres'],
      // "imp" alone also means imperative, so the answer key spells the tense out further.
      imperfect: ['imperfect', 'imperf.', 'imp.', 'imp', 'imperf'],
      future: ['future', 'fut.', 'fut'],
      perfect: ['perfect', 'perf.', 'perf', 'per.', 'per'],
      pluperfect: ['pluperfect', 'pluperf.', 'pluperf', 'plup.', 'plup', 'pp'],
      future_perfect: [
        'future perfect',
        'fut. perf.',
        'fut perf',
        'futp.',
        'futp',
        'fp',
        'futureperfect',
        'future perf',
        'fut perfect',
      ],
    },
    verb_form: { finite: ['finite', 'fin.', 'fin'], ...nonFiniteVerbForms },
    // Legacy resolved test attempts encoded non-finite form kinds in `mood`.
    mood: {
      indicative: ['indicative', 'ind.', 'ind'],
      subjunctive: ['subjunctive', 'subj.', 'subj'],
      imperative: ['imperative', 'imp.', 'imp'],
      ...nonFiniteVerbForms,
    },
    pronoun_type: abbreviated(PronounTypeSchema.options, {
      personal: 'pers',
      reflexive: 'refl',
      demonstrative: 'dem',
      intensive: 'intens',
      relative: 'rel',
      interrogative: 'interr',
      indefinite: 'indef',
      possessive: 'poss',
    }),
    declension,
    conjugation,
  };
};

const ANSWER_VARIANTS = createVariantMap();

const normalizeGenderKey = (normalized: string): string => {
  const directGenderAliases: Record<string, string> = {
    m: 'masculine',
    'masc.': 'masculine',
    masc: 'masculine',
    f: 'feminine',
    'fem.': 'feminine',
    fem: 'feminine',
    n: 'neuter',
    'neut.': 'neuter',
    neut: 'neuter',
    mf: 'masculine-feminine',
    fm: 'masculine-feminine',
  };

  if (directGenderAliases[normalized]) {
    return directGenderAliases[normalized];
  }

  const tokens = normalized
    .replace(/[.,;:!?]/g, '')
    .split(/[\s/,-]+/)
    .filter(Boolean);

  if (tokens.length >= 2) {
    const tokenSet = new Set(tokens);
    const hasMasc = tokenSet.has('m') || tokenSet.has('masc') || tokenSet.has('masculine');
    const hasFem = tokenSet.has('f') || tokenSet.has('fem') || tokenSet.has('feminine');
    if (hasMasc && hasFem) {
      return 'masculine-feminine';
    }
  }

  return normalized;
};

const variantsFor = (step: FormIdentificationStep, value: string): string[] | undefined => {
  const normalized = value.toLowerCase().trim();
  return ANSWER_VARIANTS[step]?.[step === 'gender' ? normalizeGenderKey(normalized) : normalized];
};

export const getAcceptedAnswersForStep = (step: FormIdentificationStep, correctAnswer: string): string[] =>
  variantsFor(step, correctAnswer) ?? [correctAnswer];

export const getDisplayForm = (step: FormIdentificationStep, value: string): string => {
  const variants = variantsFor(step, value);
  return variants ? variants[variants.length - 1] : value;
};
