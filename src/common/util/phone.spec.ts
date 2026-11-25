import { maskPhone, normalizeIndianPhone } from './phone';

describe('normalizeIndianPhone', () => {
  it.each([
    ['9829041234', '+919829041234'],
    ['09829041234', '+919829041234'],
    ['+91 98290 41234', '+919829041234'],
    ['919829041234', '+919829041234'],
    ['98290-41234', '+919829041234'],
  ])('normalises %s', (input, expected) => {
    expect(normalizeIndianPhone(input)).toBe(expected);
  });

  it.each(['12345', '5829041234', '+1 415 555 0100', '', 'abcdefghij'])('rejects %s', (input) => {
    expect(normalizeIndianPhone(input)).toBeNull();
  });
});

describe('maskPhone', () => {
  it('hides the last four digits', () => {
    expect(maskPhone('+919829041234')).toBe('98290 4XXXX');
  });
});
