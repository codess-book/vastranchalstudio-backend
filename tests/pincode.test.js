import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pincode } from '../src/modules/store/pincode.model.js';
import { app } from './helpers/admin.js';

/** India Post is always pretend here: nothing leaves the machine. */
const look = (pin) => request(app).get(`/api/v1/store/pincodes/${pin}`);
const office = (District, State) => ({ Name: 'Post', District, State });
const answers = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const success = (...offices) =>
  answers([{ Status: 'Success', Message: 'found', PostOffice: offices }]);

describe('pincode lookup', () => {
  let post;
  beforeEach(() => {
    post = vi.fn();
    vi.stubGlobal('fetch', post);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives the city and state from India Post, and asks only once', async () => {
    post.mockImplementation(async () =>
      success(office('Ujjain', 'Madhya Pradesh'), office('Ujjain', 'Madhya Pradesh')),
    );
    const res = await look('456335');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      pincode: '456335',
      found: true,
      city: 'Ujjain',
      state: 'Madhya Pradesh',
      cod: true,
    });
    expect((await look('456335')).body.data.city).toBe('Ujjain');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('https://api.postalpincode.in/pincode/456335');
  });

  it("turns India Post's older state names into ours", async () => {
    post.mockImplementation(async () => success(office('Srinagar', 'Jammu & Kashmir')));
    expect((await look('190001')).body.data.state).toBe('Jammu and Kashmir');
    post.mockImplementation(async () => success(office('Khorda', 'Orissa')));
    expect((await look('751001')).body.data.state).toBe('Odisha');
  });

  it('says when a pincode does not exist', async () => {
    post.mockImplementation(async () =>
      answers([{ Status: 'Error', Message: 'No records found', PostOffice: null }]),
    );
    expect((await look('999999')).body.data).toMatchObject({ found: false, city: '', state: null });
  });

  it('still helps when India Post is down, never guesses a shared one, saves nothing', async () => {
    post.mockImplementation(async () => {
      throw new TypeError('fetch failed');
    });
    expect((await look('797001')).body.data).toMatchObject({ found: null, state: 'Nagaland' });
    expect((await look('403001')).body.data.state).toBe('Goa');
    expect((await look('834001')).body.data.state).toBeNull();
    post.mockImplementation(async () => answers({ oops: true }, 503));
    expect((await look('302001')).body.data.state).toBe('Rajasthan');
    expect(await Pincode.countDocuments()).toBe(0);
  });

  it('refuses something that is not a pincode', async () => {
    const res = await look('0123');
    expect(res.status).toBe(422);
    expect(post).not.toHaveBeenCalled();
  });
});
