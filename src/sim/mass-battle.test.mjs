import test from 'node:test';
import assert from 'node:assert/strict';
import { World, isActive } from './world.js';
import { Command } from './command.js';
import { buildStage } from './stage.js';
import { Nav } from './nav.js';
import { setStage } from '../terrain.js';
import { buildScenario, SIZES } from '../scenario/scenario.js';

function deploy(total, stageId = 'field', mode = 'annihilate') {
  const stage = buildStage(stageId, SIZES[total]);
  setStage(stage);
  const w = new World(stage, new Nav(stage));
  w.command = new Command(w);
  buildScenario(w, stageId, String(total), 7, mode);
  w.command.setup();
  return w;
}

for (const total of [200000, 500000, 750000, 1000000]) {
  test(`${total} distinct active soldiers at deployment`, () => {
    const w = deploy(total);
    assert.equal(w.agents.length, total);
    assert.equal(w.counts().reduce((a, b) => a + b), total);
    assert.ok(w.agents.every((a, i) => isActive(a) && a.idx === i && a.reg.agents[a.slot] === a &&
      a.hp > 0 && Number.isFinite(a.x) && Number.isFinite(a.z)));
  });
}

test('losses remove one soldier each, with no deferred spawns', () => {
  function run() {
    const w = deploy(1000000);
    const first = w.agents[0], x = first.x, z = first.z;
    w.start();
    for (let i = 0; i < 900; i++) w.update(1 / 30);
    assert.ok(first.x !== x || first.z !== z);
    assert.equal(w.agents.length, 1000000);
    const alive = w.counts();
    assert.ok(w.kills[0] + w.kills[1] > 0);
    assert.equal(alive[0] + alive[1] + w.kills[0] + w.kills[1], w.agents.length);
    assert.ok(w.agents.every(a => !isActive(a) || (a.slot < a.reg.alive && a.reg.agents[a.slot] === a)));
    return alive;
  }
  assert.deepEqual(run(), run());
});

test('landing and relief troops start in the field', () => {
  const w = deploy(200000, 'harbor', 'reinforce');
  assert.equal(w.agents.length, 200000);
  assert.ok(w.objective.waves.every(wave => wave.done));
  assert.ok(w.regs.every(r => !r.aboard && r.alive === r.initial));
});
