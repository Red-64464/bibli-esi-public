import test from "node:test";
import assert from "node:assert/strict";
import { updateAttempt } from "../src/lib/pwaUpdate.js";

function fixture() {
  const workers = new EventTarget();
  const result = [];
  const attempt = updateAttempt(workers, () => result.push("reload"), () => result.push("retry"));
  const change = () => workers.dispatchEvent(new Event("controllerchange"));
  return { workers, result, attempt, change };
}

test("première installation ou mise à jour classique, un seul rechargement", () => {
  for (const workboxFirst of [true, false]) {
    const { workers, result, attempt, change } = fixture();
    change();
    assert.deepEqual(result, []);
    workers.controller = {};
    if (workboxFirst) attempt.confirm();
    change();
    attempt.confirm();
    attempt.fail();
    assert.deepEqual(result, ["reload"]);
  }
});

test("une mise à jour refusée ou annulée ne déclenche pas un futur rechargement", () => {
  for (const op of ["cancel", "fail"]) {
    const { workers, result, attempt, change } = fixture();
    attempt[op]();
    workers.controller = {};
    change();
    attempt.confirm();
    assert.deepEqual(result, op === "cancel" ? [] : ["retry"]);
  }
});

test("sans confirmation, le bouton redevient disponible après 15 secondes", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { workers, result, change } = fixture();
  t.mock.timers.tick(14_999);
  assert.deepEqual(result, []);
  t.mock.timers.tick(1);
  workers.controller = {};
  change();
  assert.deepEqual(result, ["retry"]);
});
