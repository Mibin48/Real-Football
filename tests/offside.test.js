// @ts-check
import { describe, it, expect } from 'vitest';
import { loadTuning } from '../src/config/loadTuning.js';
import { createPitchGeometry } from '../src/sim/PitchGeometry.js';
import { PHASES, RESTART_KINDS } from '../src/sim/state.js';
import { runOffsidePassScript } from '../src/tools/matchScripts.js';

const tuning = loadTuning();
const pitch = createPitchGeometry(tuning.pitch);

describe('offside rules', () => {
  it('calls indirect free kick when offside-masked receiver touches, and allows level / behind-ball / flip=1 mirror', () => {
    const offA = runOffsidePassScript(tuning, pitch, { team: 0, flip: 0, lineX: 12, recvOffset: 3.0 });
    expect(offA.match.restartKind).toBe(RESTART_KINDS.FREE_KICK);
    expect(offA.match.indirect).toBe(1);
    expect(offA.match.restartTeam).toBe(1);

    const levelA = runOffsidePassScript(tuning, pitch, { team: 0, flip: 0, lineX: 12, recvOffset: 0.0 });
    expect(levelA.phase).toBe(PHASES.OPEN_PLAY);

    const behindBall = runOffsidePassScript(tuning, pitch, { team: 0, flip: 0, lineX: 12, recvOffset: 3.0, behindBall: true });
    expect(behindBall.phase).toBe(PHASES.OPEN_PLAY);

    const offBFlip = runOffsidePassScript(tuning, pitch, { team: 1, flip: 1, lineX: 12, recvOffset: 3.0 });
    expect(offBFlip.match.restartKind).toBe(RESTART_KINDS.FREE_KICK);
    expect(offBFlip.match.indirect).toBe(1);
    expect(offBFlip.match.restartTeam).toBe(0);
  });
});
