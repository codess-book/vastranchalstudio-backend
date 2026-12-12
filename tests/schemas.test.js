import { describe, expect, it } from 'vitest';
import { email, objectId, pageQuery, phone, pincode, rupees } from '../src/utils/schemas.js';

describe('input schemas', () => {
  it('stores emails lowercase and trimmed', () => {
    expect(email.parse('  Neha@Example.COM ')).toBe('neha@example.com');
    expect(email.safeParse('not-an-email').error.issues[0].message).toBe('EMAIL_FORMAT');
    expect(email.safeParse('').error.issues[0].message).toBe('EMAIL_REQUIRED');
  });

  it('accepts Indian mobiles in the ways people type them', () => {
    for (const typed of ['9876543210', '+91 98765 43210', '09876543210', '98765-43210']) {
      expect(phone.parse(typed)).toBe('9876543210');
    }
    expect(phone.safeParse('1234567890').success).toBe(false);
    expect(phone.safeParse('98765').success).toBe(false);
  });

  it('checks pincodes and ids', () => {
    expect(pincode.parse('452001')).toBe('452001');
    expect(pincode.safeParse('052001').success).toBe(false);
    expect(objectId.safeParse('64b7f0c2a1b2c3d4e5f60718').success).toBe(true);
    expect(objectId.safeParse('123').error.issues[0].message).toBe('INVALID_ID');
    expect(objectId.safeParse('{"$ne":1}').success).toBe(false);
  });

  it('keeps money in whole rupees', () => {
    expect(rupees.parse(4299)).toBe(4299);
    expect(rupees.safeParse(42.5).error.issues[0].message).toBe('NUMBER_WHOLE');
    expect(rupees.safeParse(-1).success).toBe(false);
    expect(rupees.safeParse('4299').success).toBe(false);
  });

  it('falls back to sensible paging for odd input', () => {
    expect(pageQuery.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(pageQuery.parse({ page: '3', pageSize: '10' })).toEqual({ page: 3, pageSize: 10 });
    expect(pageQuery.parse({ page: 'abc', pageSize: '5000' })).toEqual({ page: 1, pageSize: 25 });
  });
});
