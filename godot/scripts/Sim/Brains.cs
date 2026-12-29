using System;
using static Vastro.U;

namespace Vastro;

/// Повадки врагов Садов и Матери Моли: перенос src/game/sim/brains.ts и bosses.ts.
public static class Brains
{
    private static V3 RotY(V3 v, double a) { double c = Math.Cos(a), s = Math.Sin(a); return new(v.X * c + v.Z * s, v.Y, -v.X * s + v.Z * c); }

    /// Стайный охотник: заходит со своей стороны, отпрыгивает и бросается.
    public static void Shade(Sim sim, Foe e, double dt, double slow)
    {
        double dx = sim.Hero.X - e.P.X, dz = sim.Hero.Z - e.P.Z, d = Math.Max(Fast(dx, dz), 1e-6);
        if (e.State == Es.Leap)
        {
            if (!sim.FlyLeap(e, dt)) return;
            if (e.Sub > 0) { e.Sub--; sim.Set(e, Es.Wind, 0.24); return; }
            sim.Set(e, Es.Move);
            e.Cd = sim.Rng.Range(1, 2);
            return;
        }
        if (e.State == Es.Wind)
        {
            sim.Settle(e, dt);
            e.Yaw = DampAngle(e.Yaw, Math.Atan2(dx, dz), 12, dt);
            if (e.T <= 0) sim.LeapTo(e, sim.Lead(0.4), Clamp(d / 17, 0.34, 0.75));
            return;
        }
        e.State = Es.Move;
        if (d < 9.5 && e.Cd <= 0)
        {
            if (d > 4.5 && sim.Rng.Next() < 0.32)
            {
                // Короткий прыжок вбок сбивает прицел, настоящий бросок следует с нового угла.
                var s = sim.Rng.Next() < 0.5 ? 1 : -1;
                var p = new V3(e.P.X - dz / d * 4.2 * s + dx / d * 1.5, 0, e.P.Z + dx / d * 4.2 * s + dz / d * 1.5);
                p.Y = sim.W.Height(p.X, p.Z);
                if (p.Y > -3) { e.Sub = 1; sim.LeapTo(e, p, 0.36); return; }
            }
            e.Sub = sim.Rng.Next() < 0.12 ? 1 : 0;
            sim.Set(e, Es.Wind, 0.32);
            return;
        }
        var side = Math.Sin(e.Phase) * Clamp((d - 4) / 14, 0, 0.85) + Math.Sin(sim.Time * 2.4 + e.Phase) * (d > 6 ? 0.4 : 0.1);
        var back = d < 3 ? -0.5 : 1;
        sim.Walk(e, dx * back + dz * side, dz * back - dx * side, e.Def.Speed * slow * (e.Elite ? 1.15 : 1), dt);
    }

    /// Кружит над головой, потом плюётся веером или складывает крылья и пикирует.
    public static void Moth(Sim sim, Foe e, double dt, double slow)
    {
        var face = Math.Atan2(sim.Hero.X - e.P.X, sim.Hero.Z - e.P.Z);
        if (e.State == Es.Leap)
        {
            e.P += e.V * dt;
            if (e.T > 0 && e.P.Y >= sim.W.Height(e.P.X, e.P.Z) + 0.8) return;
            e.V.Y = 8;
            sim.Set(e, Es.Move);
            e.Cd = sim.Rng.Range(1.8, 3.2);
            return;
        }
        if (e.State == Es.Wind)
        {
            e.V.X *= 0.9;
            e.V.Z *= 0.9;
            e.P.Y += dt * 1.5;
            e.Yaw = DampAngle(e.Yaw, face, 12, dt);
            if (e.T > 0) return;
            if (e.Sub == 1)
            {
                e.V = sim.Aim(e.P, 19, 0.6) * 19;
                sim.Set(e, Es.Leap, 1.1);
                sim.Sound("moth_screech", e.P);
                return;
            }
            var to = sim.Aim(e.P, 20, 0.7);
            var fan = e.Elite ? 5 : sim.Rng.Next() < 0.4 ? 3 : 1;
            for (var i = 0; i < fan; i++) sim.Shoot(e, RotY(to, (i - (fan - 1) / 2.0) * 0.15), 20, 0, 0.3, 0xff7ae6);
            sim.Sound("enemy_shoot", e.P);
            sim.Set(e, Es.Move);
            e.Cd = sim.Rng.Range(1.6, 2.8);
            return;
        }
        e.State = Es.Move;
        e.A += dt * 0.7;
        var r = 8 + Math.Sin(e.Phase) * 2.5;
        sim.Hover(e, sim.Hero.X + Math.Cos(e.A + e.Phase) * r, sim.Hero.Y + 4.5 + Math.Sin(sim.Time * 1.7 + e.Phase) * 1.4, sim.Hero.Z + Math.Sin(e.A + e.Phase) * r, e.Def.Speed * slow, 3, dt);
        e.Yaw = DampAngle(e.Yaw, face, 7, dt);
        if (e.Cd > 0 || Fast(sim.Hero.X - e.P.X, sim.Hero.Z - e.P.Z) >= 17) return;
        e.Sub = sim.Rng.Next() < 0.45 ? 1 : 0;
        sim.Set(e, Es.Wind, e.Sub > 0 ? 0.5 : 0.35);
    }

    /// Ходячий щит: спереди пули соскальзывают. Разгоняется, врезается и остаётся открыт.
    public static void Crab(Sim sim, Foe e, double dt, double slow)
    {
        double dx = sim.Hero.X - e.P.X, dz = sim.Hero.Z - e.P.Z, d = Math.Max(Fast(dx, dz), 1e-6), face = Math.Atan2(dx, dz);
        switch (e.State)
        {
            case Es.Stun or Es.Attack:
                sim.Settle(e, dt);
                if (e.T <= 0) sim.Set(e, Es.Move);
                return;
            case Es.Wind:
                sim.Settle(e, dt);
                e.Yaw = DampAngle(e.Yaw, face, 6, dt);
                if (e.T > 0) return;
                e.V.X = Math.Sin(e.Yaw) * 19;
                e.V.Z = Math.Cos(e.Yaw) * 19;
                sim.Set(e, Es.Roll, Clamp((d + 7) / 19, 0.6, 1.25));
                return;
            case Es.Roll:
                double px = e.P.X, pz = e.P.Z;
                sim.Settle(e, dt);
                var wall = Fast(e.P.X - px, e.P.Z - pz) / dt < 9;
                if (e.T > 0 && !wall) return;
                if (wall) sim.Sound("slam", e.P);
                sim.Set(e, Es.Stun, wall ? 2.2 : 1.1);
                e.Cd = sim.Rng.Range(1.6, 2.6);
                return;
        }
        e.State = Es.Move;
        if (e.Cd <= 0 && d < 3.6)
        {
            sim.Warn(new(e.P.X + dx / d * 2, e.P.Y, e.P.Z + dz / d * 2), 2.9 * e.Scale, 0.5, sim.DmgOut(e), 0x5fffd0);
            sim.Set(e, Es.Attack, 0.9);
            e.Cd = 1.5;
            return;
        }
        if (e.Cd <= 0 && d is > 5 and < 18 && Math.Abs(sim.Hero.Y - e.P.Y) < 4 && sim.W.Clear(e.P + new V3(0, 1.2, 0), sim.Hero + new V3(0, 1.3, 0)))
        {
            sim.Sound("crab_charge", e.P);
            sim.Set(e, Es.Wind, 0.75);
            return;
        }
        // Поворачивается медленно: обегите и бейте в мягкую спину.
        var yaw = e.Yaw;
        var s = Math.Sin(e.Phase) * 0.25;
        sim.Walk(e, dx + dz * s, dz - dx * s, e.Def.Speed * slow * (d < 3 ? 0.2 : 1), dt);
        e.Yaw = DampAngle(yaw, face, 2.4, dt);
    }

    /// Плывут парами с током между ними и отпускают медленные заряды.
    public static void Jelly(Sim sim, Foe e, double dt, double slow)
    {
        e.Yaw = DampAngle(e.Yaw, Math.Atan2(sim.Hero.X - e.P.X, sim.Hero.Z - e.P.Z), 2, dt);
        if (e.State == Es.Cast)
        {
            sim.Hover(e, e.P.X, e.P.Y, e.P.Z, 1, 4, dt);
            if (e.T > 0) return;
            var n = e.Elite ? 4 : 2;
            var to = sim.Aim(e.P, 8, 0.2);
            for (var i = 0; i < n; i++) sim.Shoot(e, RotY(to, (i - (n - 1) / 2.0) * 0.7), 8, 1.5, 0.4, 0x7affe0);
            sim.Sound("enemy_shoot", e.P);
            sim.Set(e, Es.Move);
            e.Cd = sim.Rng.Range(3, 4.6);
            return;
        }
        e.State = Es.Move;
        int pair = e.Id / 2, side = e.Id % 2 != 0 ? 1 : -1;
        double axis = sim.Time * 0.35 + pair * 1.3, r = 3.6 + Math.Sin(sim.Time * 0.7 + pair) * 1.2;
        sim.Hover(e, sim.Hero.X + Math.Cos(axis) * r * side, sim.Hero.Y + 1.7 + Math.Sin(sim.Time * 1.1) * 0.7, sim.Hero.Z + Math.Sin(axis) * r * side, e.Def.Speed * slow, 1.8, dt);
        if (e.Cd <= 0 && Fast(sim.Hero.X - e.P.X, sim.Hero.Z - e.P.Z) < 24) sim.Set(e, Es.Cast, 0.6);
    }

    public static void Queen(Sim sim, Foe e, double dt, double slow)
    {
        var rage = e.Hp / e.MaxHp < 0.5;
        var a = sim.W.Arena;
        double dx = sim.Hero.X - e.P.X, dz = sim.Hero.Z - e.P.Z, l = Math.Max(Fast(dx, dz), 1e-6), face = Math.Atan2(dx, dz);
        switch (e.State)
        {
            case Es.Leap:
                e.P.X += e.V.X * dt;
                e.P.Z += e.V.Z * dt;
                var g = Math.Max(sim.W.Height(e.P.X, e.P.Z), a.Y);
                var k = Math.Abs(e.T / e.A - 0.5) * 2;
                e.P.Y += (g + 2.4 + k * k * 9 - e.P.Y) * Math.Min(1, 7 * dt);
                if (e.T > 0) return;
                e.Sub++;
                if (rage && e.Sub < 3) Swoop(sim, e, 0.45);
                else
                {
                    sim.Set(e, Es.Move);
                    e.Cd = rage ? 1.1 : 1.8;
                }
                return;
            case Es.Wind:
                e.Yaw = DampAngle(e.Yaw, face, 8, dt);
                e.V.X *= 0.92;
                e.V.Z *= 0.92;
                e.P.Y += dt * 2;
                if (e.T > 0) return;
                e.V.X = dx / l * ((l + 16) / 1.5);
                e.V.Z = dz / l * ((l + 16) / 1.5);
                e.A = 1.5;
                e.Yaw = face;
                sim.Set(e, Es.Leap, 1.5);
                sim.Sound("moth_screech", e.P);
                return;
            case Es.Cast:
                e.Yaw = DampAngle(e.Yaw, face, 4, dt);
                sim.Hover(e, a.X + Math.Cos(sim.Time * 0.4) * 5, a.Y + 11, a.Z + Math.Sin(sim.Time * 0.4) * 5, 7, 2, dt);
                if ((e.WayUntil -= dt) <= 0)
                {
                    e.WayUntil = rage ? 0.2 : 0.28;
                    e.A += 0.36;
                    var n = rage ? 7 : 5;
                    for (var i = 0; i < n; i++)
                    {
                        var q = e.A + i / (double)n * Tau;
                        sim.Shoot(e, new V3(Math.Cos(q), -0.42 - 0.18 * Math.Sin(e.A * 2.3), Math.Sin(q)).Norm(), 13, 0, 0.46, 0xff6fe0, e.P - new V3(0, 0.5, 0));
                    }
                    sim.Sound("enemy_shoot", e.P);
                }
                if (e.T <= 0) { sim.Set(e, Es.Move); e.Cd = 1.6; }
                return;
            case Es.Roar:
                if (e.T <= 0) sim.Set(e, Es.Move);
                return;
        }
        e.State = Es.Move;
        sim.Hover(e, a.X + Math.Cos(sim.Time * 0.35) * 14, a.Y + 10 + Math.Sin(sim.Time) * 1.5, a.Z + Math.Sin(sim.Time * 0.35) * 14, e.Def.Speed * slow, 2, dt);
        e.Yaw = DampAngle(e.Yaw, face, 4, dt);
        if (e.Cd > 0) return;
        e.Move = (e.Move + 1 + sim.Rng.Int(3)) % 4;
        e.Sub = 0;
        switch (e.Move)
        {
            case 0:
                e.WayUntil = 0;
                sim.Set(e, Es.Cast, rage ? 4.2 : 3.2);
                break;
            case 1: Swoop(sim, e, 0.8); break;
            case 2:
                for (var i = 0; i < (rage ? 9 : 6); i++)
                {
                    double q = sim.Rng.Next() * Tau, far = i == 0 ? 0 : sim.Rng.Range(2, 10);
                    var p = new V3(sim.Hero.X + Math.Cos(q) * far + sim.HeroV.X * 0.5, 0, sim.Hero.Z + Math.Sin(q) * far + sim.HeroV.Z * 0.5);
                    p.Y = sim.W.Height(p.X, p.Z);
                    sim.Warn(p, 3.4, 1 + i * 0.16, sim.DmgOut(e), 0xff6fe0);
                }
                sim.Sound("boss_roar", e.P);
                sim.Set(e, Es.Roar, 1.4);
                e.Cd = 2;
                break;
            default:
                for (var i = 0; i < 3; i++) sim.Spawn(rage && i % 3 == 2 ? "jelly" : "moth", e.P.X + sim.Rng.Range(-5, 5), e.P.Z + sim.Rng.Range(-5, 5), false);
                for (var i = 0; i < 3; i++) sim.Spawn("shade", a.X + sim.Rng.Range(-20, 20), a.Z + sim.Rng.Range(-20, 20), false);
                sim.Sound("boss_roar", e.P);
                sim.Set(e, Es.Roar, 1.2);
                e.Cd = 3;
                break;
        }
    }
    private static void Swoop(Sim sim, Foe e, double wind)
    {
        double dx = sim.Hero.X - e.P.X, dz = sim.Hero.Z - e.P.Z, l = Math.Max(Fast(dx, dz), 1e-6);
        for (var i = 0; i < 6; i++)
        {
            var d = l - 9 + i * 4.4;
            var p = new V3(e.P.X + dx / l * d, 0, e.P.Z + dz / l * d);
            p.Y = sim.W.Height(p.X, p.Z);
            sim.Warn(p, 3, wind + 0.35 + d / (l + 16) * 1.2, 0, 0xff6fe0);
        }
        sim.Set(e, Es.Wind, wind);
    }
}
