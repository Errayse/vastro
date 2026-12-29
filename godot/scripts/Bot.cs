using System;
using System.Collections.Generic;
using System.Linq;
using static Vastro.U;

namespace Vastro;

/// Проходит остров сам: им проверяются правила и плавность.
public sealed class Bot
{
    public bool Aim;
    private Flow? way;
    private int goal = -1;
    private double t, stuckT, pickT = 3, wait;
    private V3 was;
    private int gun;

    /// Для снимков: бот стоит и жмёт то, что велено.
    public Keys? Script;

    public Keys Think(Game g, double dt)
    {
        if (Script is { } s) return s;
        var k = new Keys { Pick = -1 };
        var (sim, body) = (g.Sim, g.Body);
        t += dt;
        wait -= dt;
        var next = sim.Phase == Phase.Beacons ? (sim.Active >= 0 ? sim.Active : Enumerable.Range(0, 3).Where(i => sim.Charge[i] < 1).MinBy(i => Fast(sim.Beacons[i].X - body.P.X, sim.Beacons[i].Z - body.P.Z))) : sim.Phase == Phase.Depart ? 4 : 3;
        var to = next < 3 ? new V3(sim.Beacons[next].X, 0, sim.Beacons[next].Z) : next == 3 ? sim.W.Arena : sim.W.Spawn;
        if (next != goal && (goal < 0 || goal >= 3 || sim.Charge[goal] >= 1 || next >= 3))
        {
            goal = next;
            way = new Flow(sim.W.Footing, to.X, to.Z);
        }
        else if (goal < 3) to = new V3(sim.Beacons[goal].X, 0, sim.Beacons[goal].Z);

        var far = Fast(to.X - body.P.X, to.Z - body.P.Z);
        var foe = sim.Foes.Where(e => !e.Dead && (e.P - body.P).Len < 32 && sim.W.Clear(body.EyePos, e.Center)).MinBy(e => (e.P - body.P).Len);
        var busy = sim.Active >= 0 || sim.Phase == Phase.Boss;
        double mx, mz;
        if (busy) { var a = t * 0.6; mx = to.X + Math.Cos(a) * 8 - body.P.X; mz = to.Z + Math.Sin(a) * 8 - body.P.Z; }
        else
        {
            var p = far < 6 ? (to.X, to.Z) : way?.Next(sim.W, body.P.X, body.P.Z) ?? (to.X, to.Z);
            mx = p.X - body.P.X;
            mz = p.Z - body.P.Z;
        }
        var look = foe != null ? Math.Atan2(foe.Center.X - body.P.X, foe.Center.Z - body.P.Z) : Math.Atan2(mx, mz);
        body.Yaw = DampAngle(body.Yaw, look, 12, dt);
        var pitch = foe != null ? Math.Atan2(foe.Center.Y - body.EyePos.Y, Fast(foe.Center.X - body.P.X, foe.Center.Z - body.P.Z)) : 0;
        body.Pitch = Damp(body.Pitch, pitch, 12, dt);
        var l = Math.Max(Fast(mx, mz), 1e-6);
        double sn = Math.Sin(body.Yaw), cs = Math.Cos(body.Yaw);
        k.Fwd = (mx * sn + mz * cs) / l;
        k.Side = (-mx * cs + mz * sn) / l;
        if (far < 3 && !busy) k.Fwd = k.Side = 0;
        k.Fire = foe != null && Math.Abs(Wrap(look - body.Yaw)) < 0.12;
        k.FireHit = k.Fire;
        k.Dash = foe is { State: Es.Leap or Es.Roll } && (foe.P - body.P).Len < 5;
        k.Use = far < 4 && wait <= 0;
        if (k.Use) wait = 0.5;
        if ((pickT -= dt) <= 0)
        {
            pickT = 9;
            k.Pick = gun = (gun + 1) % 4;
        }
        if ((stuckT -= dt) <= 0)
        {
            if (!busy && (body.P - was).Len < 2 && far > 5) k.Jump = true;
            was = body.P;
            stuckT = 0.6;
        }
        return k;
    }
}
