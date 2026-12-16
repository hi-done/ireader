// 陪读猫的动作衔接与横幅边界
import { describe, expect, it } from 'vitest'
import { catWalkDistance, catWalkFrame, nextCatPose } from './heroCat'

describe('陪读猫', () => {
  it('先散步再看书，一分钟后打盹，睡着后不再自动切换', () => {
    const walk = nextCatPose('idle', false)!
    const read = nextCatPose(walk.pose, false)!
    const sleep = nextCatPose(read.pose, false)!
    expect([walk.pose, read.pose, sleep.pose]).toEqual(['walk', 'read', 'sleep'])
    expect(walk.after + read.after + sleep.after).toBe(60_000)
    expect(nextCatPose(sleep.pose, false)).toBeNull()
  })

  it('摸头、击掌后回到待机', () => {
    for (const pose of ['pet', 'high-five'] as const) {
      expect(nextCatPose(pose, false)).toEqual({ after: 1500, pose: 'idle' })
    }
  })

  it('减少动态效果时不主动散步，仍能手动看书和打盹', () => {
    expect(nextCatPose('idle', true)).toBeNull()
    expect(nextCatPose('walk', true)?.pose).toBe('read')
    expect(nextCatPose('read', true)?.pose).toBe('sleep')
  })

  it('只走留白能容纳的距离，不越过书名', () => {
    expect(catWalkDistance(680, 220)).toBe(220)
    expect(catWalkDistance(280, 220)).toBe(60)
    expect(catWalkDistance(150, 160)).toBe(0)
  })

  it('起步和折返时正面收爪，去程和回程朝向相反', () => {
    expect([0, 90, 180, 270].map(ms => catWalkFrame(ms, .8).turn)).toEqual([0, 1, 2, 3])
    expect(catWalkFrame(6000, .8).travel).toBe(0)
    const pivot = [2730, 2810, 2890, 3000, 3110, 3190, 3270].map(ms => catWalkFrame(ms, .8))
    expect(pivot.map(frame => frame.turn)).toEqual([3, 2, 1, 0, 1, 2, 3])
    expect(pivot.every(frame => frame.travel === .8)).toBe(true)
    expect(catWalkFrame(1500, .8).direction).toBe(1)
    expect(catWalkFrame(4500, .8).direction).toBe(-1)
  })

  it('每趟按顺序走完三轮八帧步态，切换朝向时保持原位', () => {
    for (const start of [360, 3300]) {
      const frames = Array.from({ length: 235 }, (_, i) => catWalkFrame(start + i * 10, 1))
      const steps = frames.filter(frame => frame.turn === null).map(frame => frame.step).filter((step, i, all) => step !== all[i - 1])
      const cycle = [2, 3, 4, 5, 6, 7, 0, 1]
      expect(steps).toEqual([...cycle, ...cycle, ...cycle, 2])
    }
    expect(catWalkFrame(2990, 1).travel).toBe(catWalkFrame(3010, 1).travel)
  })
})
