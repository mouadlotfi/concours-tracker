import { expect, test } from 'bun:test';

import type { Env } from './config';
import { loadAll, mergeConcours } from './concours-store';
import { advanceStoredConcours, fetchWadifaDetail, mapApiConcours, normalizeDetailValue, normalizeDetails, type MatchedConcours } from './scraper';

/** Serve one HTML body for every fetch made inside `run`. */
async function withFetch(html: string, run: () => Promise<void>): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(html)) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('removes the salary navigation label without changing amounts or other fields', () => {
  expect(normalizeDetailValue('Salaire', '5794.68 DH — Voir le salaire de ce grade →')).toBe('5794.68 DH');
  expect(normalizeDetailValue('Salaire :', '10901.92 DH — Voir le salaire de ce grade →')).toBe('10901.92 DH');
  expect(normalizeDetailValue('Salaire', '5794.68 DH')).toBe('5794.68 DH');
  expect(normalizeDetailValue('Salaire', 'Non précisé')).toBe('Non précisé');
  expect(normalizeDetailValue('Autre', '5794.68 DH — Voir le salaire de ce grade →'))
    .toBe('5794.68 DH — Voir le salaire de ce grade →');
});

test('cleans salary labels in existing stored details when loading listings', async () => {
  const env = {
    DB: {
      prepare: () => ({
        all: async () => ({
          results: [{
            id: 'salary',
            title: 'Technicien',
            wadifaUrl: 'https://example.com/salary',
            details: JSON.stringify({
              Salaire: '5794.68 DH — Voir le salaire de ce grade →',
              Région: 'Oriental',
            }),
          }],
        }),
      }),
    },
  } as unknown as Env;
  const [item] = await loadAll(env);
  expect(item.details).toEqual({ Salaire: '5794.68 DH', Région: 'Oriental' });
});

test('scrapes the salary amount without the source navigation link', async () => {
  await withFetch(`
    <div id="InfosJob"><div class="job-overview-inner"><ul>
      <li><span>Salaire</span><h5><strong>5794.68 DH</strong>
        — <a href="/salary">Voir le salaire de ce grade →</a></h5></li>
      <li><span>Région</span><h5>Oriental</h5></li>
    </ul></div></div>
  `, async () => {
    const detail = await fetchWadifaDetail('https://www.wadifa-info.com/fr/105018/');
    expect(detail.details).toEqual({ Salaire: '5794.68 DH', Région: 'Oriental' });
  });
});

test('collapses duplicate detail labels and hides redundant application-mode rows', () => {
  expect(normalizeDetails({
    Postes: '2 postes',
    'Nombre de postes': '2 postes',
    'Diplômes': 'Diplôme de Technicien',
    'Diplômes requis': 'Diplôme de Technicien Spécialisé',
    'Salaire estimé': '5,200 – 7,100 DH',
    'Type de dépôt': 'Dépôt électronique du dossier de candidature',
    'Mode de dépôt': 'Dépôt électronique',
    'Région': 'Casablanca-Settat',
    'Champ vide': '   ',
  })).toEqual({
    Postes: '2 postes',
    'Diplômes': 'Diplôme de Technicien Spécialisé',
    'Salaire': '5,200 – 7,100 DH',
    'Dépôt': 'Électronique',
    'Région': 'Casablanca-Settat',
  });
});

test('reduces the submission channel to Papier or Électronique', () => {
  expect(normalizeDetails({
    'Type de dépôt': 'Dépôt papier du dossier de candidature — préparer le dossier →',
  })).toEqual({ 'Dépôt': 'Papier' });
  expect(normalizeDetails({ 'Type de dépôt': 'Dépôt électronique du dossier de candidature' }))
    .toEqual({ 'Dépôt': 'Électronique' });
  expect(normalizeDetails({ 'Type de dépôt': 'Dépôt sur place' })).toEqual({ 'Dépôt': 'Dépôt sur place' });
});

test('drops the "Aucun poste" placeholder instead of showing zero openings', () => {
  expect(normalizeDetails({ 'Nombre de postes': 'Aucun poste', Postes: 'Aucun poste' })).toEqual({});
  expect(normalizeDetails({ Postes: 'Aucun poste précisé' })).toEqual({});
  expect(normalizeDetails({ Postes: '3 postes' })).toEqual({ Postes: '3 postes' });
});




test('reads the current detail markup (wf-ov values and dates table)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(`
    <h1>Concours de recrutement de 2 Techniciens</h1>
    <table class="wf-dates-t"><tbody>
      <tr><th>Date de publication</th><td><time datetime="2026-11-04">04/11/2026</time></td></tr>
      <tr><th>Date limite de candidature</th><td><strong>19/11/2026</strong>
        <span class="wf-dates-left">15 jours restants</span></td></tr>
    </tbody></table>
    <div id="InfosJob"><div class="job-overview-inner"><ul>
      <li><span>Nombre de postes</span><div class="wf-ov">2 postes</div></li>
      <li><span>Région</span><div class="wf-ov">Casablanca-Settat</div></li>
    </ul></div></div>
  `)) as typeof fetch;
  try {
    const detail = await fetchWadifaDetail('https://www.wadifa-info.com/fr/176907/');
    expect(detail.details['Nombre de postes']).toBe('2 postes');
    expect(detail.details['Région']).toBe('Casablanca-Settat');
    expect(detail.details['Date limite de dépôt des candidatures']).toBe('19/11/2026');
    expect(detail.depositDeadlineIso).toBe('2026-11-19T23:59:59.999Z');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ignores the 0-post placeholder in detail titles', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(
    '<h1>Concours de recrutement de 0 Maître de conférences grade a</h1>'
  )) as typeof fetch;
  try {
    const detail = await fetchWadifaDetail('https://www.wadifa-info.com/fr/176900/');
    expect(detail.title).toBeNull();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not erase stored fields when merging', () => {
  const base: MatchedConcours = {
    id: '95377',
    wadifaUrl: 'https://www.wadifa-info.com/fr/95377/Ministère-des-Affaires-étrangères-concours-de-recrutement',
    sourceUrl: null,
    title: "Ingénieur d'etat",
    matchReason: '',
    depositDeadlineIso: null,
    concoursDateIso: null,
    details: { 'Administration qui recrute': '', 'Date limite de dépôt des candidatures': '10/08/2026' },
  };
  const merged = mergeConcours(base, { ...base, details: { 'Administration qui recrute': '' } });

  expect(merged.details['Administration qui recrute']).toBe('Ministère des Affaires étrangères');
  expect(merged.depositDeadlineIso).toBe('2026-08-10T23:59:59.999Z');
});


test('reads detail values from the current wf-ov markup', async () => {
  await withFetch(`
    <div id="InfosJob"><div class="job-overview-inner"><ul>
      <li><span>Spécialités requises</span>
        <div class="wf-ov wf-val"><a class="wf-chip" href="/x">développement informatique</a></div></li>
      <li><span>Date du concours</span><div class="wf-ov">14/11/2026</div></li>
    </ul></div></div>
  `, async () => {
    const detail = await fetchWadifaDetail('https://www.wadifa-info.com/fr/136528/');
    expect(detail.details['Spécialités requises']).toBe('développement informatique');
    expect(detail.concoursDateIso).toBe('2026-11-14T00:00:00.000Z');
  });
});

test('maps a wadifa API item to the classifier shape', () => {
  const mapped = mapApiConcours({
    id: 188248,
    grade: 'Technicien de 3ème grade',
    employer: 'Préfecture de Marrakech - LOUDAYA',
    posts: 3,
    deadline: '2026-12-18',
    exam_date: '2027-01-24',
    url: 'https://www.wadifa-info.com/fr/188248/Technicien',
    official_notice: 'https://www.emploi-public.ma/fr/concours/details/06ba',
    specialties: ['génie civil', 'développement informatique'],
    diplomas: ['Diplôme de Technicien Spécialisé'],
    published: '2026-12-02',
    region: 'Marrakech-Safi',
    city: 'Marrakech',
    salary_min: 5795,
    salary_max: 5795,
    salary_estimated: false,
    recruitment_type: 'Recrutement régulier',
    electronic: true,
  });

  expect(mapped.id).toBe('188248');
  expect(mapped.title).toBe('Préfecture de Marrakech - LOUDAYA : concours de recrutement 3 Technicien de 3ème grade');
  expect(mapped.administration).toBe('Préfecture de Marrakech - LOUDAYA');
  expect(mapped.posts).toBe('3');
  expect(mapped.specialties).toBe('génie civil développement informatique');
  expect(mapped.diplomas).toBe('Diplôme de Technicien Spécialisé');
  expect(mapped.deadlineText).toBe('18/12/2026');
  expect(mapped.depositDeadlineIso).toBe('2026-12-18T23:59:59.999Z');
  expect(mapped.concoursDateIso).toBe('2027-01-24T00:00:00.000Z');
  expect(mapped.sourceUrl).toBe('https://www.emploi-public.ma/fr/concours/details/06ba');
  expect(mapped.region).toBe('Marrakech-Safi');
  expect(mapped.publishedText).toBe('02/12/2026');
  expect(mapped.salary).toBe('5795 DH');
  expect(mapped.recruitmentType).toBe('Recrutement régulier');
  expect(mapped.deposit).toBe('Électronique');
});

test('drains only a bounded batch of pending listings per run', async () => {
  const pending = (id: string): MatchedConcours => ({
    id,
    wadifaUrl: `https://www.wadifa-info.com/fr/${id}/`,
    sourceUrl: null,
    title: 'Ingénieur',
    matchReason: '',
    depositDeadlineIso: null,
    concoursDateIso: null,
    details: {},
  });
  const items = [pending('1'), pending('2')];

  await withFetch('<h1>Développeur web</h1>', async () => {
    const advanced = await advanceStoredConcours({} as Env, items, 1);
    expect(advanced.length).toBe(1);
    expect(advanced[0]!.aiRelevant).toBe(true);
    expect(advanced[0]!.classificationSource).toBe('rules');
  });

  expect(items[1]!.aiRelevant).toBeUndefined();
});
