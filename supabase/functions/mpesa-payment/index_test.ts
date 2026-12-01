import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { PREMIUM_PRICE_KES } from './paymentRules.ts';

Deno.test('premium payment amount remains KSH 50', () => {
  assertEquals(PREMIUM_PRICE_KES, 50);
});