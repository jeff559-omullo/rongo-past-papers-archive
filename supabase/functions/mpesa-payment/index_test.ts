import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { PREMIUM_PRICE_KES } from './paymentRules.ts';

Deno.test('premium payment amount remains KSH 20', () => {
  if (PREMIUM_PRICE_KES !== 20) throw new Error('unexpected premium price');
});