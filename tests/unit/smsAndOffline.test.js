const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEmergencySms } = require('../../server/services/smsParser');

test('SMS parser auto-captures >= 90% of emergency report fields including coordinates & vulnerability', () => {
  const parsed = parseEmergencySms(
    'HELP FLOOD 13.1018,77.5955 5 people trapped elderly wheelchair near Yelahanka Lake',
    '+91-9845077112'
  );

  assert.equal(parsed.channel, 'SMS');
  assert.equal(parsed.category, 'trapped');
  assert.equal(parsed.location.lat, 13.1018);
  assert.equal(parsed.location.lng, 77.5955);
  assert.equal(parsed.affectedPeopleCount, 5);
  assert.equal(parsed.accessibilityNeeds.elderly, true);
  assert.equal(parsed.accessibilityNeeds.mobilityImpaired, true);
  assert.ok(parsed.autoCapturedFields.percentage >= 90);
});

test('SMS parser resolves landmark via local gazetteer when coordinates are omitted', () => {
  const parsed = parseEmergencySms('URGENT FIRE Peenya Industrial Area 7 workers injured', '+91-9845011111');
  assert.equal(parsed.category, 'fire');
  assert.equal(parsed.affectedPeopleCount, 7);
  assert.ok(Math.abs(parsed.location.lat - 13.0285) < 0.01);
  assert.ok(parsed.autoCapturedFields.percentage >= 90);
});
