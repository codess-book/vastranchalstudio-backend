import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as schemas from './content.schemas.js';
import * as content from './content.service.js';
import * as reels from './reel.service.js';

/**
 * The website's content, for team members who may edit it:
 *   /admin/home      banners: slides, brand line, the two edits, our story
 *   /admin/reels     "Watch & shop" videos
 *   /admin/lookbook  the lookbook band and its looks
 *   /admin/pages     about us, FAQs, policies
 */
export const contentRouter = Router();
// Only these paths: the router is mounted on /admin itself.
contentRouter.use(
  ['/home', '/reels', '/lookbook', '/pages'],
  requirePermission(PERMISSIONS.CONTENT),
);

const send = (fn) => async (req, res) => sendSuccess(res, { data: await fn(req) });
const created = (fn) => async (req, res) => sendCreated(res, await fn(req));

const byItem = { params: schemas.itemParams };
const move = validate({ ...byItem, body: schemas.moveBody });

// ── Home banners ───────────────────────────────────────────────────────────

contentRouter.get(
  '/home',
  send(() => content.getHome()),
);

contentRouter.post(
  '/home/slides',
  validate({ body: schemas.slideBody }),
  created((req) => content.createSlide(req, req.body)),
);
contentRouter.put(
  '/home/slides/:id',
  validate({ ...byItem, body: schemas.slideBody }),
  send((req) => content.updateSlide(req, req.params.id, req.body)),
);
contentRouter.post(
  '/home/slides/:id/move',
  move,
  send((req) => content.moveSlide(req, req.params.id, req.body.by)),
);
contentRouter.delete(
  '/home/slides/:id',
  validate(byItem),
  send((req) => content.deleteSlide(req, req.params.id)),
);
contentRouter.put(
  '/home/brand-line',
  validate({ body: schemas.brandLineBody }),
  send((req) => content.saveBrandLine(req, req.body)),
);
contentRouter.put(
  '/home/edits',
  validate({ body: schemas.editsBody }),
  send((req) => content.saveEdits(req, req.body)),
);
contentRouter.put(
  '/home/story',
  validate({ body: schemas.storyBody }),
  send((req) => content.saveStory(req, req.body)),
);

// ── Reels ───────────────────────────────────────────────────────────────────

const byReel = { params: schemas.reelParams };

contentRouter.get(
  '/reels',
  send(() => reels.listReels()),
);
contentRouter.post(
  '/reels',
  validate({ body: schemas.reelBody }),
  created((req) => reels.createReel(req, req.body)),
);
contentRouter.put(
  '/reels/:id',
  validate({ ...byReel, body: schemas.reelBody }),
  send((req) => reels.updateReel(req, req.params.id, req.body)),
);
contentRouter.post(
  '/reels/:id/move',
  validate({ ...byReel, body: schemas.moveBody }),
  send((req) => reels.moveReel(req, req.params.id, req.body.by)),
);
contentRouter.delete(
  '/reels/:id',
  validate(byReel),
  send((req) => reels.deleteReel(req, req.params.id)),
);

// ── Lookbook ────────────────────────────────────────────────────────────────

contentRouter.get(
  '/lookbook',
  send(() => content.getLookbook()),
);
contentRouter.put(
  '/lookbook',
  validate({ body: schemas.lookbookIntroBody }),
  send((req) => content.saveLookbookIntro(req, req.body)),
);
contentRouter.post(
  '/lookbook/looks',
  validate({ body: schemas.lookBody }),
  created((req) => content.createLook(req, req.body)),
);
contentRouter.put(
  '/lookbook/looks/:id',
  validate({ ...byItem, body: schemas.lookBody }),
  send((req) => content.updateLook(req, req.params.id, req.body)),
);
contentRouter.post(
  '/lookbook/looks/:id/move',
  move,
  send((req) => content.moveLook(req, req.params.id, req.body.by)),
);
contentRouter.delete(
  '/lookbook/looks/:id',
  validate(byItem),
  send((req) => content.deleteLook(req, req.params.id)),
);

// ── Pages ───────────────────────────────────────────────────────────────────

contentRouter.get(
  '/pages',
  send(() => content.getPages()),
);
contentRouter.put(
  '/pages/about',
  validate({ body: schemas.aboutBody }),
  send((req) => content.saveAbout(req, req.body)),
);
contentRouter.put(
  '/pages/faq',
  validate({ body: schemas.faqBody }),
  send((req) => content.saveFaq(req, req.body)),
);
contentRouter.put(
  '/pages/policies/:slug',
  validate({ params: schemas.policyParams, body: schemas.policyBody }),
  send((req) => content.savePolicy(req, req.params.slug, req.body)),
);
