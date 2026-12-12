import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteContent } from '../src/modules/content/siteContent.model.js';
import { storage } from '../src/services/media/index.js';
import { addMember, photo, signedIn } from './helpers/admin.js';

const API = '/api/v1/admin';

const slide = (overrides = {}) => ({
  eyebrow: 'Festive Edit',
  lines: ['The Silk', 'Story'],
  cta: 'Shop sarees',
  to: '/collections/sarees',
  image: photo('hero', 'banners'),
  mobileImage: null,
  visible: true,
  startsOn: '',
  endsOn: '',
  ...overrides,
});

const look = (name) => ({
  title: `Look ${name}`,
  label: 'Sarees',
  to: '/collections/sarees',
  image: photo(name, 'lookbook'),
});

describe('website content', () => {
  let owner;
  let destroy;
  beforeEach(async () => {
    owner = await signedIn(await addMember());
    destroy = vi.spyOn(storage, 'destroy').mockResolvedValue({ result: 'ok' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('starts with ready wording and no photos', async () => {
    const home = (await owner.get(`${API}/home`)).body.data;
    expect(home.slides).toEqual([]);
    expect(home.story.heading).toBeTruthy();
    expect(home.story.image).toBeNull();

    const pages = (await owner.get(`${API}/pages`)).body.data;
    expect(Object.keys(pages.policies)).toEqual(
      expect.arrayContaining(['shipping', 'returns', 'cancellation', 'privacy', 'terms']),
    );
    expect(pages.about.image).toBeNull();

    const lookbook = (await owner.get(`${API}/lookbook`)).body.data;
    expect(lookbook).toMatchObject({ visible: false, looks: [] });
  });

  it('adds, edits, moves and deletes slides, always keeping one showing', async () => {
    const first = await owner.post(`${API}/home/slides`).send(slide());
    expect(first.status).toBe(201);
    const second = await owner.post(`${API}/home/slides`).send(slide({ lines: ['Wedding', ''] }));
    const ids = async () => (await owner.get(`${API}/home`)).body.data.slides.map((s) => s.id);
    expect(await ids()).toEqual([first.body.data.id, second.body.data.id]);

    await owner.post(`${API}/home/slides/${second.body.data.id}/move`).send({ by: -1 });
    expect(await ids()).toEqual([second.body.data.id, first.body.data.id]);

    // Turning off the only other live one would leave the slideshow empty.
    await owner.put(`${API}/home/slides/${second.body.data.id}`).send(slide({ visible: false }));
    const off = await owner
      .put(`${API}/home/slides/${first.body.data.id}`)
      .send(slide({ endsOn: '2020-01-01' }));
    expect(off.status).toBe(409);
    expect(off.body.error).toMatchObject({ code: 'SLIDE_NEED_ONE_LIVE', field: 'visible' });

    const last = await owner.delete(`${API}/home/slides/${first.body.data.id}`);
    expect(last.body.error.code).toBe('SLIDE_LAST_LIVE');
    expect((await owner.delete(`${API}/home/slides/${second.body.data.id}`)).status).toBe(200);
  });

  it('checks slides: heading, link, photo, dates, and at most six', async () => {
    const cases = [
      [{ lines: ['', ''] }, 'HEADING_REQUIRED', 'lines.0'],
      [{ cta: ' ' }, 'BUTTON_TEXT_REQUIRED', 'cta'],
      [{ to: 'sarees' }, 'LINK_FORMAT', 'to'],
      [{ image: null }, 'DESKTOP_PHOTO_REQUIRED', 'image'],
      [
        { image: { ...photo(), url: 'https://elsewhere.test/a.jpg' } },
        'PHOTO_NOT_UPLOADED',
        'image',
      ],
      [{ startsOn: '2026-12-20', endsOn: '2026-12-10' }, 'END_BEFORE_START', 'endsOn'],
    ];
    for (const [change, code, field] of cases) {
      const res = await owner.post(`${API}/home/slides`).send(slide(change));
      expect(res.status, code).toBe(422);
      expect(res.body.error).toMatchObject({ code, field });
    }
    for (let i = 0; i < 6; i += 1) await owner.post(`${API}/home/slides`).send(slide());
    const full = await owner.post(`${API}/home/slides`).send(slide());
    expect(full.body.error).toMatchObject({ code: 'SLIDES_FULL', params: { max: 6 } });
  });

  it('removes a replaced photo from Cloudinary, unless it is used elsewhere', async () => {
    const { body } = await owner.post(`${API}/home/slides`).send(slide());
    const story = (await owner.get(`${API}/home`)).body.data.story;
    // The story uses the slide's photo too: replacing it on the slide keeps the file.
    await owner.put(`${API}/home/story`).send({ ...story, image: photo('hero', 'banners') });
    await owner
      .put(`${API}/home/slides/${body.data.id}`)
      .send(slide({ image: photo('new', 'banners') }));
    expect(destroy).not.toHaveBeenCalled();

    await owner.put(`${API}/home/story`).send({ ...story, image: photo('story', 'banners') });
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/banners/hero', 'image');
    const doc = await SiteContent.findById('home').lean();
    expect(doc.media.sort()).toEqual([
      'vastranchal/test/banners/new',
      'vastranchal/test/banners/story',
    ]);
  });

  it('saves the brand line, the edits and the story', async () => {
    const line = await owner
      .put(`${API}/home/brand-line`)
      .send({ eyebrow: 'For every story', text: 'Dressed in *tradition*.' });
    expect(line.status).toBe(200);

    const { edits } = (await owner.get(`${API}/home`)).body.data;
    const noPhoto = await owner.put(`${API}/home/edits`).send(edits);
    expect(noPhoto.body.error).toMatchObject({ code: 'PHOTO_REQUIRED', field: '0.image' });
    const saved = await owner
      .put(`${API}/home/edits`)
      .send(edits.map((e, i) => ({ ...e, image: photo(`edit${i}`, 'banners') })));
    expect(saved.status).toBe(200);

    const story = await owner.put(`${API}/home/story`).send({
      heading: 'Woven with intention',
      text: 'Our story.',
      cta: '',
      to: '/pages/about',
      image: photo('story', 'banners'),
    });
    expect(story.body.data.cta).toBe('Discover our story');

    const home = (await owner.get(`${API}/home`)).body.data;
    expect(home.brandLine.text).toBe('Dressed in *tradition*.');
    expect(home.edits[1].image.publicId).toBe('vastranchal/test/banners/edit1');
  });

  it('runs the lookbook: needs three looks to show, keeps three while showing', async () => {
    const intro = { visible: true, eyebrow: '', heading: ['The art', 'of drape'], text: '' };
    const early = await owner.put(`${API}/lookbook`).send(intro);
    expect(early.body.error).toMatchObject({ code: 'LOOKBOOK_NEEDS_LOOKS', params: { min: 3 } });

    const ids = [];
    for (const name of ['a', 'b', 'c']) {
      ids.push((await owner.post(`${API}/lookbook/looks`).send(look(name))).body.data.id);
    }
    expect((await owner.put(`${API}/lookbook`).send(intro)).status).toBe(200);

    await owner.post(`${API}/lookbook/looks/${ids[2]}/move`).send({ by: -1 });
    const order = (await owner.get(`${API}/lookbook`)).body.data.looks.map((l) => l.title);
    expect(order).toEqual(['Look a', 'Look c', 'Look b']);

    const keep = await owner.delete(`${API}/lookbook/looks/${ids[0]}`);
    expect(keep.body.error).toMatchObject({ code: 'LOOKS_MIN', params: { min: 3 } });

    const bad = await owner.post(`${API}/lookbook/looks`).send({ ...look('d'), to: '' });
    expect(bad.body.error).toMatchObject({ code: 'LOOK_LINK_REQUIRED', field: 'to' });
  });

  it('saves pages, refusing misspelled fill-ins and empty FAQ topics', async () => {
    const { policies, faq } = (await owner.get(`${API}/pages`)).body.data;
    const shipping = policies.shipping;
    const typo = await owner.put(`${API}/pages/policies/shipping`).send({
      ...shipping,
      sections: [{ title: 'Charges', text: 'Free above {freeShipingMin}.' }],
    });
    expect(typo.body.error).toMatchObject({
      code: 'FILL_IN_UNKNOWN',
      field: 'sections.0.text',
      params: { name: 'freeShipingMin' },
    });

    const ok = await owner.put(`${API}/pages/policies/shipping`).send({
      ...shipping,
      sections: [{ title: 'Charges', text: 'Free above {freeShippingMin}.' }],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.sections[0].id).toBeTruthy();
    expect(ok.body.data.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect((await owner.put(`${API}/pages/policies/nope`).send(shipping)).status).toBe(404);

    const empty = await owner.put(`${API}/pages/faq`).send([{ topic: 'Orders', items: [] }]);
    expect(empty.body.error).toMatchObject({
      code: 'FAQ_TOPIC_EMPTY',
      params: { topic: 'Orders' },
    });
    expect((await owner.put(`${API}/pages/faq`).send(faq)).status).toBe(200);

    const about = await owner.put(`${API}/pages/about`).send({
      heading: 'Our story',
      text: 'Hello',
      image: photo('about', 'pages'),
      values: [],
      closing: { heading: 'Come by', text: '' },
    });
    expect(about.status).toBe(200);
  });

  it('is only for people who may edit the website', async () => {
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    expect((await staff.get(`${API}/home`)).status).toBe(403);
    expect((await staff.get(`${API}/reels`)).status).toBe(403);
    expect((await staff.put(`${API}/pages/faq`).send([])).status).toBe(403);
    // Other sections are not affected by the website's permission.
    expect((await staff.get(`${API}/auth/me`)).status).toBe(200);

    const manager = await signedIn(await addMember({ email: 'm@shop.test', role: 'manager' }));
    expect((await manager.get(`${API}/lookbook`)).status).toBe(200);
  });
});
