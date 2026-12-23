const test = require('node:test');
const assert = require('node:assert/strict');
const { pickNode, buildStartBody, pathLevelSpecifics, guessFor, decodeJwtSub } = require('../lib/api');

const skillNode = (over = {}) => ({
  id: '03b36ca3f7d434d6836cc6c1becf02cf',
  state: 'active',
  type: 'skill',
  subtype: 'regular',
  debugName: 'Innovation, Lesson 3',
  finishedSessions: 0,
  absoluteNodeIndex: 1623,
  pathLevelMetadata: { skillId: '824b13d069befdd02fe08b12128205f2', crownLevelIndex: 0, treeId: '1a5422fce7f9cc05e96a406cbece8cbf', nodeState: 'active', lessonNumber: null },
  pathLevelSessionMetadata: { skillSessionConfigurationData: { levelIndex: 0, lessonNumber: 3, overrideSessionLength: null, isEarlySkillOfALevelIMUSection: false } },
  pathLevelClientData: { skillId: '824b13d069befdd02fe08b12128205f2', crownLevelIndex: 0 },
  ...over,
});

test('pickNode skips chest/radio and falls back to a unit_test skill', () => {
  const nodes = [
    { id: 'c', state: 'active', type: 'chest' },
    { id: 'r', state: 'active', type: 'duo_radio' },
    { id: 's', state: 'unit_test', type: 'skill' },
  ];
  assert.equal(pickNode(nodes).id, 's');
  assert.equal(pickNode([{ id: 'c', state: 'active', type: 'chest' }]), null);
});

test('pickNode prefers an active skill node', () => {
  const nodes = [
    { id: 's2', state: 'unit_test', type: 'skill' },
    { id: 's1', state: 'active', type: 'skill' },
  ];
  assert.equal(pickNode(nodes).id, 's1');
});

test('unit_test skill uses sourceLevel metadata for the start body', () => {
  const node = {
    id: '03b36ca3f7d434d6836cc6c1becf02cf',
    state: 'unit_test',
    type: 'skill',
    finishedSessions: 0,
    pathLevelMetadata: { unitIndex: 172, nodeState: 'unit_test' },
    pathLevelSessionMetadata: { unitTestSessionConfigurationData: { lessonNumber: 2 } },
    pathLevelClientData: { skillIds: ['824b13d069befdd02fe08b12128205f2'], unitIndex: 172 },
    sourceLevel: skillNode({ state: 'locked' }),
  };
  const body = buildStartBody(node);
  assert.equal(body.type, 'LESSON');
  assert.equal(body.skillId, '824b13d069befdd02fe08b12128205f2');
  assert.equal(body.levelIndex, 0);
  assert.deepEqual(body.pathLevelSessionMetadata, node.sourceLevel.pathLevelSessionMetadata);
  assert.ok(Array.isArray(body.pathExperiments));
});

test('lesson start body keeps the array shape of pathExperiments', () => {
  const body = buildStartBody(skillNode());
  assert.equal(body.type, 'LESSON');
  assert.ok(Array.isArray(body.challengeTypes) && body.challengeTypes.includes('translate'));
  assert.ok(Array.isArray(body.pathExperiments));
  assert.equal(body.lessonNumber, undefined);
});

test('unit_review and practice start bodies follow their real field sets', () => {
  const review = buildStartBody({
    id: '654ff3bc6cc7650938d70b9bf2b88144',
    state: 'active',
    type: 'unit_review',
    pathLevelMetadata: { anchorSkillId: '824b13d069befdd02fe08b12128205f2', indexSinceAnchorSkill: 0, unitIndex: 170, nodeState: 'active' },
    pathLevelSessionMetadata: { unitReviewSessionConfigurationData: { lessonNumbers: null, lessonNumber: 1 } },
    pathLevelClientData: { skillIds: ['824b13d069befdd02fe08b12128205f2'], sessionType: 'UNIT_REVIEW' },
  });
  assert.equal(review.type, 'UNIT_REVIEW');
  assert.deepEqual(review.skillIds, ['824b13d069befdd02fe08b12128205f2']);

  const spaced = buildStartBody({
    id: '9c63e977ebbc69b0bd09eeccbf78f6a9',
    state: 'active',
    type: 'practice',
    pathLevelMetadata: { anchorSkillId: '8282667ad3b8dbfcb8f9d99ee5ec6367', indexSinceAnchorSkill: 0, treeId: '1a5422fce7f9cc05e96a406cbece8cbf', nodeState: 'active' },
    pathLevelSessionMetadata: { spacedRepetitionPartitionData: { skillIds: ['a', 'b'] } },
    pathLevelClientData: { spacedRepetitionSkillIds: ['a', 'b'] },
  });
  assert.equal(spaced.type, 'SPACED_REPETITION');
  assert.equal(spaced.lexemePracticeType, 'practice_level');
  assert.deepEqual(spaced.skillIds, ['a', 'b']);

  const coursePractice = buildStartBody({
    id: '84a94755b15d4279b27f3ad30c697b6b',
    state: 'active',
    type: 'practice',
    pathLevelMetadata: { anchorSkillId: '824b13d069befdd02fe08b12128205f2', indexSinceAnchorSkill: 0, treeId: '1a5422fce7f9cc05e96a406cbece8cbf', nodeState: 'active' },
    pathLevelSessionMetadata: { spacedRepetitionPartitionData: null, coursePracticePartitionData: { numCoursePracticeSessions: 2, indexOfCoursePracticeSession: 0 } },
    pathLevelClientData: { skillIds: ['x', 'y'] },
  });
  assert.equal(coursePractice.type, 'LEXEME_PRACTICE');
  assert.deepEqual(coursePractice.skillIds, ['x', 'y']);
});

test('pathLevelSpecifics uses the node metadata and fills lessonNumber when missing', () => {
  const s = pathLevelSpecifics(skillNode({ finishedSessions: 2 }));
  assert.equal(s.skillId, '824b13d069befdd02fe08b12128205f2');
  assert.equal(s.lessonNumber, 3);
  assert.equal(s.nodeState, 'active');

  const r = pathLevelSpecifics({ type: 'unit_review', pathLevelMetadata: { anchorSkillId: 'x', unitIndex: 170, nodeState: 'active' }, pathLevelClientData: {} });
  assert.deepEqual(r, { anchorSkillId: 'x', unitIndex: 170, nodeState: 'active' });
});

test('guessFor takes answers from the session response fields', () => {
  assert.equal(guessFor({ type: 'translate', correctSolutions: ['People can take tours of the castle daily.'] }), 'People can take tours of the castle daily.');
  assert.equal(guessFor({ type: 'gapFill', choices: ['jobs', 'cigarettes', 'husbands'], correctIndex: 0 }), 'jobs');
  assert.deepEqual(guessFor({ type: 'match', pairs: [] }), []);
  assert.equal(guessFor({ type: 'select', choices: ['a', 'b'], correctIndices: [1] }), 'b');
});

test('decodeJwtSub reads sub from a base64url payload', () => {
  const payload = Buffer.from(JSON.stringify({ sub: 736172079422534 })).toString('base64url');
  assert.equal(decodeJwtSub(`hdr.${payload}.sig`), '736172079422534');
  assert.equal(decodeJwtSub('not-a-jwt'), '');
});
