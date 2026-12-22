const test = require('node:test');
const assert = require('node:assert/strict');
const story = require('../lib/story');

test('Rule 11: stuck story spinner waits 60s, reloads once, then gives up', () => {
  assert.equal(typeof story.shouldReloadStuckStory, 'function');
  assert.ok(story.DEFAULT_LIMITS.narratingWaitMs >= 60000);
  // 只有 narrating（继续按钮转圈/disabled）才会触发 reload，且每轮故事最多一次
  assert.equal(story.shouldReloadStuckStory('narrating', false), true);
  assert.equal(story.shouldReloadStuckStory('narrating', true), false);
  assert.equal(story.shouldReloadStuckStory('unknown', false), false);
  assert.equal(story.shouldReloadStuckStory('ready', false), false);
});
