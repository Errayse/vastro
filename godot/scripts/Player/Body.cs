using System;
using System.Collections.Generic;
using static Vastro.U;

namespace Vastro;

/// Что нажато в этом кадре. Бот и человек отдают одно и то же.
public struct Keys
{
    public double Fwd, Side;
    public bool Jump, Dash, SlideHit, Slide, Hook, HookHit, Fire, FireHit, Reload, Swap, Use, Aim;
    public int Pick;
}

public enum Did { Jump, AirJump, Land, Dash, Slide, Pad, Step, Fall, HookEnd }

/// Движение от первого лица: перенос src/game/player/body.ts.
public sealed class Body(World w)
{
    private const double Grav = 24, R = 0.42, Tall = 1.75, Step = 0.62;
    public V3 P, V;
    public double Yaw, Pitch, Eye = 1.62, Air, Invuln, DashT, SinceDash = 9, HookCd, DashFill;
    public bool Grounded, Sliding;
    public int JumpsLeft = 2, Dashes = 2;
    public bool Hooked;
    public V3 HookAt;
    public int HookFoe = -1;
    public double HookT, HookFly;
    private double coyote, buffer, slideCd, stride, safeT, padCd;
    private V3 dashDir, safe;
    public readonly List<(Did What, double Speed)> Events = [];

    public double Speed => Fast(V.X, V.Z);
    /// Взгляд с учётом отдачи: туда и летит пуля.
    public double KickX, KickY;
    public V3 Look
    {
        get
        {
            double y = Yaw + KickX, p = Clamp(Pitch + KickY, -1.55, 1.55), c = Math.Cos(p);
            return new(Math.Sin(y) * c, Math.Sin(p), Math.Cos(y) * c);
        }
    }
    public V3 EyePos => new(P.X, P.Y + Eye, P.Z);
    public V3 Right => new(-Math.Cos(Yaw), 0, Math.Sin(Yaw));

    public void Place(V3 p, double yaw)
    {
        P = safe = p;
        V = default;
        Yaw = yaw;
        Pitch = 0;
        Hooked = Sliding = false;
        DashT = 0;
        Invuln = 1.5;
    }
    public void StartHook(V3 p, int foe, double dist)
    {
        Hooked = true;
        HookAt = p;
        HookFoe = foe;
        HookT = 0;
        HookFly = dist / 130;
    }
    public void EndHook()
    {
        if (!Hooked) return;
        Hooked = false;
        HookCd = 3.6;
        JumpsLeft = Math.Max(JumpsLeft, 1);
        if (V.Y > -4) V.Y = Math.Min(V.Y + 4.5, 16);
        Events.Add((Did.HookEnd, 0));
    }

    public void Update(double dt, in Keys k)
    {
        Invuln -= dt;
        SinceDash += dt;
        slideCd -= dt;
        padCd -= dt;
        if (!Hooked) HookCd -= dt;
        if (Dashes < 2)
        {
            DashFill += dt / 2.1;
            if (DashFill >= 1) { DashFill = 0; Dashes++; }
        }
        else DashFill = 0;

        double sn = Math.Sin(Yaw), cs = Math.Cos(Yaw), wx = sn * k.Fwd - cs * k.Side, wz = cs * k.Fwd + sn * k.Side, wl = Fast(wx, wz);
        if (wl > 0) { wx /= wl; wz /= wl; }
        const double max = 8.8;

        if (k.Jump) buffer = 0.13;
        buffer -= dt;
        coyote = Grounded ? 0.12 : coyote - dt;

        if (k.Dash && Dashes > 0 && DashT <= 0)
        {
            Dashes--;
            DashT = 0.17;
            SinceDash = 0;
            Invuln = Math.Max(Invuln, 0.26);
            dashDir = wl > 0 ? new(wx, 0, wz) : new(sn, 0, cs);
            Sliding = false;
            EndHook();
            Events.Add((Did.Dash, 0));
        }
        if (k.SlideHit && !Grounded && V.Y > -30 && !Hooked) V.Y = -30;
        if (k.Slide && Grounded && !Sliding && slideCd <= 0 && Speed > 3.5)
        {
            Sliding = true;
            var q = Math.Min(Math.Max(Speed * 1.12, 14.5), 30) / Speed;
            V.X *= q;
            V.Z *= q;
            Events.Add((Did.Slide, 0));
        }
        if (Sliding && (!k.Slide || Speed < 5)) { Sliding = false; slideCd = 0.3; }

        if (DashT > 0)
        {
            DashT -= dt;
            var sp = DashT > 0 ? 30 : 12;
            V = new(dashDir.X * sp, Grounded ? Math.Max(V.Y, 0) : Math.Max(V.Y * 0.4, 0), dashDir.Z * sp);
        }
        else if (Grounded)
        {
            if (Sliding)
            {
                var n = w.Normal(P.X, P.Z);
                V.X += n.X * 30 * dt + wx * 8 * dt;
                V.Z += n.Z * 30 * dt + wz * 8 * dt;
                var q = Math.Exp(-0.75 * dt);
                V.X *= q;
                V.Z *= q;
            }
            else
            {
                // Лишняя скорость уходит медленно, остановка быстрая.
                var fr = Speed > max + 0.5 ? 3.2 : wl > 0 ? 6 : 11;
                var q = Math.Max(0, 1 - fr * dt);
                V.X *= q;
                V.Z *= q;
                Accelerate(wx, wz, wl > 0 ? max : 0, 13, dt);
            }
        }
        else Accelerate(wx, wz, max * 0.95, 4.2, dt);

        if (buffer > 0 && (coyote > 0 || JumpsLeft > 0))
        {
            var ground = coyote > 0;
            buffer = 0;
            EndHook();
            if (ground)
            {
                V.Y = Sliding ? 9.8 : 9.4;
                JumpsLeft = 1;
                coyote = 0;
            }
            else
            {
                JumpsLeft--;
                V.Y = Math.Max(V.Y, 0) * 0.3 + 9.8;
                // Прыжок в воздухе разворачивает разгон туда, куда жмут.
                if (wl > 0)
                {
                    var sp = Math.Max(Speed, max * 0.8);
                    V.X = V.X * 0.35 + wx * sp * 0.65;
                    V.Z = V.Z * 0.35 + wz * sp * 0.65;
                }
            }
            Grounded = Sliding = false;
            DashT = 0;
            Events.Add((ground ? Did.Jump : Did.AirJump, 0));
        }

        var grav = V.Y < 0 ? Grav * 1.18 : Grav;
        if (Hooked)
        {
            HookT += dt;
            if (HookT > HookFly)
            {
                var d = HookAt - new V3(P.X, P.Y + 1, P.Z);
                var l = d.Len;
                grav *= 0.3;
                V += d.Norm() * (95 * dt);
                var sp = V.Len;
                if (sp > 29) V *= 29 / sp;
                if (l < 2.6 || HookT > 2.4 || !k.Hook) EndHook();
            }
        }
        if (DashT <= 0) V.Y = Math.Max(V.Y - grav * dt, -48);
        Move(dt);
        Pads();

        Eye = Damp(Eye, Sliding ? 0.95 : 1.62, 14, dt);
        if (Grounded && !Sliding && Speed > 2 && (stride += Speed * dt) > 2.9)
        {
            stride = 0;
            Events.Add((Did.Step, Speed));
        }
        safeT -= dt;
        if (Grounded && safeT <= 0 && P.Y > -1 && w.Normal(P.X, P.Z).Y > 0.9) { safe = P; safeT = 0.4; }
        if (P.Y < World.AbyssY + 2)
        {
            Place(safe + new V3(0, 1, 0), Yaw);
            Events.Add((Did.Fall, 0));
        }
    }

    private void Accelerate(double wx, double wz, double wish, double k, double dt)
    {
        var add = wish - (V.X * wx + V.Z * wz);
        if (wish <= 0 || add <= 0) return;
        var a = Math.Min(add, k * wish * dt);
        V.X += wx * a;
        V.Z += wz * a;
    }

    private void Move(double dt)
    {
        // Мелкие шаги не дают рывку проскочить сквозь колонну.
        var n = Math.Max(1, (int)Math.Ceiling(V.Len * dt / 0.35));
        double h = dt / n, fall = V.Y;
        var was = Grounded;
        for (var i = 0; i < n; i++)
        {
            double ox = P.X, oy = P.Y, oz = P.Z;
            P.X += V.X * h;
            P.Z += V.Z * h;
            var g0 = w.Height(P.X, P.Z);
            // Склон круче шага работает как стена, вдоль которой можно скользить.
            var run = Fast(P.X - ox, P.Z - oz);
            if (g0 > oy + 0.05 && g0 - w.Height(ox, oz) > run * 2.1 && run > 1e-4)
            {
                var nn = w.Normal(P.X, P.Z);
                if (nn.Y < 0.5)
                {
                    var l = Math.Max(Fast(nn.X, nn.Z), 1e-6);
                    var into = (V.X * nn.X + V.Z * nn.Z) / l;
                    if (into < 0)
                    {
                        V.X -= nn.X / l * into;
                        V.Z -= nn.Z / l * into;
                        P.X = ox + V.X * h;
                        P.Z = oz + V.Z * h;
                    }
                }
            }
            if (w.Resolve(ref P, R, Tall, Grounded || V.Y > 0 ? Step : 0.25))
            {
                double rx = (P.X - ox) / h, rz = (P.Z - oz) / h;
                if (rx * rx + rz * rz < V.X * V.X + V.Z * V.Z) { V.X = rx; V.Z = rz; }
            }
            P.Y += V.Y * h;
            if (V.Y > 0)
            {
                var c = w.Ceiling(P.X, P.Z, oy);
                if (P.Y + Tall > c) { P.Y = c - Tall; V.Y = 0; }
            }
            var g = w.GroundAt(P.X, P.Z, Math.Max(oy, P.Y), Step);
            var snap = was && V.Y <= 0.01 && DashT <= 0 ? 0.55 : 0;
            if (P.Y <= g || snap > 0 && P.Y - g < snap && g > -20)
            {
                fall = Math.Min(fall, V.Y);
                P.Y = g;
                V.Y = 0;
                Grounded = true;
            }
            else Grounded = false;
        }
        if (Grounded)
        {
            JumpsLeft = Math.Max(JumpsLeft, 1);
            if (!was && Air > 0.12) Events.Add((Did.Land, -fall));
            Air = 0;
        }
        else
        {
            if (was) JumpsLeft = Math.Max(JumpsLeft, 1);
            Air += dt;
        }
    }

    private void Pads()
    {
        if (padCd > 0) return;
        foreach (var q in w.Pads)
        {
            if (Fast(q.X - P.X, q.Z - P.Z) > 1.7 || Math.Abs(P.Y - q.Y) > 1) continue;
            V = new(q.Vx, q.Vy, q.Vz);
            P.Y += 0.2;
            Grounded = Sliding = false;
            JumpsLeft = 1;
            padCd = 0.6;
            Events.Add((Did.Pad, 0));
            return;
        }
    }
}

public sealed class Spring(double k, double c)
{
    public double X, V, K = k;
    public double Update(double dt)
    {
        for (var left = Math.Min(dt, 0.1); left > 1e-6; left -= 0.008)
        {
            var h = Math.Min(left, 0.008);
            V += (-K * X - c * V) * h;
            X += V * h;
        }
        return X;
    }
}

/// Отдача ведёт сам прицел: перенос src/game/player/recoil.ts.
public sealed class Recoil
{
    private const double Limit = 0.085;
    public double X, Y;
    private double tx, ty, since = 9;
    private int n;
    public void Shot(WeaponDef def, double hold)
    {
        var up = 0.0135 * Math.Pow(def.Kick, 0.8) * hold;
        n = since > 0.35 ? 0 : n + 1;
        var r = Random.Shared;
        // Очередь сначала лезет вверх, потом гуляет из стороны в сторону: этому можно научиться.
        var drift = def.Auto ? Math.Sin(n * 0.42) * Math.Min(1, n / 5.0) * 0.6 : (r.NextDouble() - 0.5) * 0.7;
        ty = Math.Min(Limit, ty + up * (1 - 0.55 * (ty / Limit)));
        tx = Clamp(tx + up * drift + (r.NextDouble() - 0.5) * up * 0.3, -Limit * 0.6, Limit * 0.6);
        since = 0;
    }
    /// Мышь, которую тянут вниз против подъёма, гасит отдачу насовсем.
    public double Absorb(double dy)
    {
        if (dy >= 0 || ty <= 0) return dy;
        var take = Math.Min(Math.Min(-dy, ty), Math.Max(Y, 0));
        ty -= take;
        Y -= take;
        return dy + take;
    }
    public void Update(double dt)
    {
        since += dt;
        var back = since < 0.12 ? 2.2 : 8.5;
        tx = Damp(tx, 0, back, dt);
        ty = Damp(ty, 0, back, dt);
        X = Damp(X, tx, 38, dt);
        Y = Damp(Y, ty, 38, dt);
    }
}
