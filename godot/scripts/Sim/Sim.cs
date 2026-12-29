using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using static Vastro.U;

namespace Vastro;

public enum Es { Spawn, Move, Wind, Leap, Attack, Cast, Roll, Stun, Roar, Idle }
public enum Phase { Beacons, Gate, Boss, Depart, Done }

public sealed class Foe
{
    public required EnemyDef Def;
    public required string Type;
    public int Id, Move, Sub;
    public V3 P, Prev, V;
    public double Kx, Kz, Yaw, PrevYaw, Hp, MaxHp, T, Cd, Phase, A, Scale = 1, WayT, Slip, MarkT, Room = 0.12;
    public double Burn, BurnDps, BurnTick;
    public (double X, double Z) Mark;
    public (double X, double Z)? Way;
    public double WayUntil, Bitten;
    public Es State = Es.Spawn;
    public bool Elite, Dead;
    // Только для показа.
    public double Age, StateT, Flash, Moving;
    public Es Seen = Es.Spawn;
    public V3 Center => Def.Flying ? P : new(P.X, P.Y + Def.H * 0.5 * Scale, P.Z);
    public V3 Weak => new(P.X + Math.Sin(Yaw) * Def.Weak.Z * Scale, P.Y + Def.Weak.Y * Scale, P.Z + Math.Cos(Yaw) * Def.Weak.Z * Scale);
    /// Панцирь крепок спереди.
    public bool Plated(V3 from)
    {
        if (Type != "crab" || State is Es.Stun or Es.Spawn) return false;
        double dx = from.X - P.X, dz = from.Z - P.Z;
        return (dx * Math.Sin(Yaw) + dz * Math.Cos(Yaw)) / Math.Max(Fast(dx, dz), 1e-6) > 0.25;
    }
}

public sealed class Bolt { public V3 P, V; public double R, Dmg, Home, Life = 6; public int Color; public bool Near; }
public sealed class Tele { public V3 P; public double R, Delay, T, Dmg; public int Color; public bool Big; }
public readonly record struct Drop(V3 P, double Born);

/// Правила рейса на одного: перенос src/game/sim/host.ts, brains.ts и bosses.ts для врагов Садов.
public sealed class Sim
{
    private const double Hard = 0.85, HardDmg = 0.68, Leap = 45, Left = 125;
    private const int Cap = 34;
    public readonly World W;
    public readonly Rng Rng;
    public readonly List<Foe> Foes = [];
    public readonly List<Bolt> Bolts = [];
    public readonly List<Tele> Teles = [];
    public readonly List<Drop> Drops = [];
    public readonly double[] Charge = new double[3];
    public readonly List<Poi> Beacons;
    public Phase Phase = Phase.Beacons;
    public int Active = -1, Kills, Level = 1;
    public double Time, Age, Xp;
    public Foe? Boss;
    // Игрок, каким его видит остров.
    public V3 Hero, HeroV;
    public bool HeroUp = true;
    public double Tide = -99;
    public int TideOn;
    private double tideT = 48;

    // Что случилось за тик: игра показывает и озвучивает.
    public event Action<Foe, bool>? Died;
    public event Action<string, V3>? Cue;
    public event Action<int>? Lit;
    public event Action<Phase>? Turned;
    public event Action<Foe, double, bool>? Hurt;
    public event Action? Levelled;

    private double credits, spawnT = 6, stress, breathT, farT;
    private string breath = "build";
    private int nextId = 1;
    private Flow? flow;
    private Task<Flow>? flowing;
    private double flowT;
    private ushort[] flowA, flowB;
    private int flowAt = -1;

    public Sim(World w, int seed)
    {
        W = w;
        Rng = new Rng((uint)seed);
        Beacons = w.Pois.Where(p => p.Kind == "beacon").ToList();
        flowA = new ushort[w.Heights.Length];
        flowB = new ushort[w.Heights.Length];
    }

    public double Threat => 1 + Minutes * 0.13 + Charge.Count(c => c >= 1) * 0.16;
    private double Minutes => Age / 60;
    public double DmgOut(Foe e) => Round(e.Def.Dmg * HardDmg * (1 + Minutes * 0.013) * (e.Elite ? 1.35 : 1));

    public void Tick(double dt)
    {
        Time += dt;
        Age += dt;
        foreach (var e in Foes)
        {
            e.Prev = e.P;
            e.PrevYaw = e.Yaw;
        }
        TideTick(dt);
        if (Active >= 0)
        {
            var b = Beacons[Active];
            if (HeroUp && Fast(Hero.X - b.X, Hero.Z - b.Z) < 14) AddCharge(dt / 38);
            else Charge[Active] = Math.Max(0, Charge[Active] - dt / 90);
        }
        Chase(dt);
        Director(dt);
        for (var i = 0; i < Foes.Count; i++) if (!Foes[i].Dead) Act(Foes[i], dt);
        Foes.RemoveAll(e => e.Dead);
        Separate();
        if ((farT -= dt) <= 0)
        {
            farT = 1;
            Foes.RemoveAll(e => !e.Def.Boss && Fast(e.P.X - Hero.X, e.P.Z - Hero.Z) > Left);
        }
    }

    private static readonly double[] cycle = [62, 5, 20];
    /// Сразу полная вода: для снимков.
    public void Flood() => (TideOn, tideT) = (2, cycle[2]);
    private void TideTick(double dt)
    {
        if (W.Rule != "tide") return;
        if ((tideT -= dt) <= 0)
        {
            TideOn = (TideOn + 1) % 3;
            tideT = cycle[TideOn];
            if (TideOn == 1) Cue?.Invoke("tide_rise", Hero);
            if (TideOn == 0) Cue?.Invoke("tide_fall", Hero);
        }
        var k = TideOn == 2 ? 1 : TideOn == 1 ? Smooth(0, 1, 1 - tideT / 5) : Smooth(0, 1, (tideT - 56) / 6);
        Tide = W.TideY - 15 + 15 * k;
    }

    // ------------------------------------------------------------ маяки и босс

    public void Kindle(int i)
    {
        if (Phase != Phase.Beacons || Active >= 0 || Charge[i] >= 1) return;
        Active = i;
        credits = Math.Max(credits, 5 + Threat * 2);
        spawnT = 1.5;
        Cue?.Invoke("beacon_start", new(Beacons[i].X, Beacons[i].Y + 3, Beacons[i].Z));
    }
    private void AddCharge(double v)
    {
        if (Active < 0) return;
        var i = Active;
        Charge[i] = Clamp01(Charge[i] + v);
        if (Charge[i] < 1) return;
        Active = -1;
        credits = 0;
        spawnT = 9;
        var b = Beacons[i];
        foreach (var e in Foes.ToArray())
        {
            if (Fast(e.P.X - b.X, e.P.Z - b.Z) > 42) continue;
            if (e.Elite) Damage(e, e.MaxHp * 0.4, false, true);
            else Kill(e, false);
        }
        AddXp(28);
        Lit?.Invoke(i);
        if (Charge.All(c => c >= 1)) Turn(Phase.Gate);
    }
    private void Turn(Phase p)
    {
        Phase = p;
        Turned?.Invoke(p);
    }
    public void CallBoss()
    {
        if (Phase != Phase.Gate) return;
        foreach (var e in Foes.ToArray()) Kill(e, false);
        Boss = Spawn("mothqueen", W.Arena.X, W.Arena.Z, false);
        Boss.MaxHp = Boss.Hp = Boss.Def.Hp * Hard * (1 + Minutes * 0.018);
        Boss.T = 3.2;
        Boss.P.Y = Boss.Prev.Y = W.Arena.Y + 11;
        Turn(Phase.Boss);
    }
    public void Leave() { if (Phase == Phase.Depart) Turn(Phase.Done); }

    // ------------------------------------------------------------ урон

    public Foe Spawn(string type, double x, double z, bool elite)
    {
        var def = Db.Game.Enemies[type];
        var hp = def.Hp * Hard * (1 + Minutes * 0.05) * (elite ? 3 : 1);
        var g = W.Height(x, z);
        var e = new Foe
        {
            Def = def, Type = type, Id = nextId++, P = new(x, g + (def.Flying ? 5 : 0), z), Yaw = Rng.Next() * Tau, Hp = hp, MaxHp = hp, T = 0.75, Cd = Rng.Range(0.4, 1.8),
            Phase = Rng.Next() * Tau, A = Rng.Next() * Tau, Elite = elite, Scale = elite ? 1.3 : 1, WayT = Rng.Next() * 0.25, Mark = (x, z), MarkT = Time + 1,
        };
        e.Prev = e.P;
        e.PrevYaw = e.Yaw;
        Foes.Add(e);
        if (elite) Cue?.Invoke("elite_spawn", e.P);
        else if (Rng.Next() < 0.4) Cue?.Invoke("enemy_spawn", e.P);
        return e;
    }

    public void Damage(Foe e, double dmg, bool crit, bool silent = false)
    {
        if (e.Dead || e.State == Es.Spawn && e.Def.Boss) return;
        if (e.Def.Boss)
        {
            var full = Math.Min(dmg, e.Room * e.MaxHp);
            e.Room -= full / e.MaxHp;
            dmg = full + (dmg - full) * 0.15;
        }
        e.Hp -= dmg;
        if (!silent) Hurt?.Invoke(e, dmg, crit);
        if (e.Hp <= 0) Kill(e, true);
    }
    public void Ignite(Foe e, double dmg)
    {
        e.Burn = 4;
        e.BurnDps = Math.Max(e.BurnDps * 0.7, Math.Min(dmg * 0.22 + 8, 160));
    }
    public void Push(Foe e, double dx, double dz, double k)
    {
        if (e.Def.Boss) return;
        var l = Math.Max(Fast(dx, dz), 1e-6);
        if (e.Type == "crab") k *= 0.45;
        e.Kx += dx / l * k;
        e.Kz += dz / l * k;
    }
    public void Explode(V3 p, double r, double dmg, double push, bool fire)
    {
        foreach (var e in Foes.ToArray())
        {
            var c = e.Center;
            var d = new V3(c.X - p.X, (c.Y - p.Y) * 0.7, c.Z - p.Z).Len - e.Def.R;
            if (d > r || e.Dead) continue;
            var fall = 1 - 0.55 * Clamp01(d / r);
            Push(e, c.X - p.X, c.Z - p.Z, push * fall);
            if (fire) Ignite(e, dmg * fall);
            Damage(e, dmg * fall, false);
        }
    }

    public void Kill(Foe e, bool mine)
    {
        if (e.Dead) return;
        e.Dead = true;
        if (mine)
        {
            Kills++;
            AddXp(e.Def.Xp * (e.Elite ? 3.5 : 1));
            if (!e.Def.Boss && (e.Elite || Rng.Next() < 0.055 + e.Def.Cost * 0.008))
                for (var i = 0; i < (e.Elite ? 2 : 1); i++) DropAt(e.P.X + Rng.Range(-1.5, 1.5), e.P.Z + Rng.Range(-1.5, 1.5));
        }
        Died?.Invoke(e, mine);
        if (Active >= 0 && mine) AddCharge(0.006 + e.Def.Cost * 0.002);
        if (!e.Def.Boss) return;
        Boss = null;
        Bolts.Clear();
        Teles.Clear();
        foreach (var o in Foes.ToArray()) Kill(o, false);
        for (var i = 0; i < 6; i++) DropAt(e.P.X + Math.Cos(i / 6.0 * Tau) * 4, e.P.Z + Math.Sin(i / 6.0 * Tau) * 4);
        Turn(Phase.Depart);
    }
    private void DropAt(double x, double z)
    {
        var y = W.Height(x, z);
        if (y > World.AbyssY + 8) Drops.Add(new(new(x, y + 0.6, z), Time));
    }
    private void AddXp(double v)
    {
        Xp += v;
        while (Xp >= Need(Level))
        {
            Xp -= Need(Level++);
            Levelled?.Invoke();
        }
    }
    public static double Need(int level) => Round(55 * Math.Pow(1.19, level - 1) + 25 * level);

    // ------------------------------------------------------------ кто и когда выходит

    private void Director(double dt)
    {
        if (Phase is Phase.Depart or Phase.Gate or Phase.Done || !HeroUp) return;
        var close = 0;
        foreach (var e in Foes) if (Fast(e.P.X - Hero.X, e.P.Z - Hero.Z) < 38) close++;
        stress = Clamp01(stress + (close > 0 ? close * 0.0035 : -0.05) * dt);
        breathT += dt;
        void To(string s) { breath = s; breathT = 0; }
        if (Active >= 0 || Phase == Phase.Boss) To("peak");
        else if (breath == "build" && (stress > 0.75 || breathT > 75)) To("peak");
        else if (breath == "peak" && breathT > 6) To("rest");
        else if (breath == "rest" && breathT > (close > 3 ? 45 : 26)) { stress = 0; To("build"); }

        var mood = Phase == Phase.Boss ? 0.32 : Active >= 0 ? 1.25 : (breath == "rest" ? 0.1 : breath == "peak" ? 0.9 : 0.6) * (W.OnTrail(Hero.X, Hero.Z) ? 0.7 : 1);
        credits += dt * (0.8 + Threat * 0.62) * 1.1 * mood;
        spawnT -= dt;
        if (spawnT > 0 || breath == "rest" && Active < 0 && Phase != Phase.Boss) return;
        spawnT = Active >= 0 ? Rng.Range(1.8, 3.2) : Rng.Range(4, 7);
        if (credits < 2 || Foes.Count >= Cap) return;
        if (SpawnPoint(Active >= 0 ? Beacons[Active] : null) is not { } at) return;
        var eliteChance = Clamp((Threat - 1.7) * 0.035, 0, 0.22);
        double budget = credits, spent = 0;
        for (var guard = 0; spent < budget && Foes.Count < Cap && guard < 10; guard++)
        {
            var type = Pick(budget - spent + 0.5);
            var cost = Db.Game.Enemies[type].Cost;
            if (cost > budget - spent + 0.5) break;
            var elite = Rng.Next() < eliteChance && budget - spent > cost * 2;
            double x = at.X + Rng.Range(-4, 4), z = at.Z + Rng.Range(-4, 4);
            if (W.Height(x, z) < -3 || double.IsInfinity(W.Walk.Far(x, z))) continue;
            Spawn(type, x, z, elite);
            spent += cost * (elite ? 2.5 : 1);
        }
        credits = Math.Max(0, credits - spent);
    }
    private string Pick(double price)
    {
        var fits = W.Level.Enemies.Where(p => Db.Game.Enemies[p.Key] is { } d && d.Cost <= price && d.MinThreat <= Threat).ToList();
        if (fits.Count == 0) return W.Level.Enemies.First().Key;
        var roll = Rng.Next() * fits.Sum(p => p.Value);
        foreach (var (k, v) in fits) if ((roll -= v) < 0) return k;
        return fits[0].Key;
    }
    private (double X, double Z)? SpawnPoint(Poi? center)
    {
        double cx = center?.X ?? Hero.X, cz = center?.Z ?? Hero.Z, near = center != null ? 19 : 26, far = center != null ? 32 : 46, best = double.NegativeInfinity;
        (double, double)? at = null;
        for (var i = 0; i < 14; i++)
        {
            double a = Rng.Next() * Tau, d = Rng.Range(near, far), x = cx + Math.Cos(a) * d, z = cz + Math.Sin(a) * d, h = W.Height(x, z);
            if (h < -2 || double.IsInfinity(W.Walk.Far(x, z))) continue;
            var score = -Math.Abs(h - Hero.Y) + Rng.Next() * 5;
            if (score > best) { best = score; at = (x, z); }
        }
        return at;
    }

    // ------------------------------------------------------------ движение

    /// Карта дорог к игроку считается в другом потоке, в двух переменных буферах.
    private void Chase(double dt)
    {
        flowT -= dt;
        if (flowing is { IsCompleted: true })
        {
            flow = flowing.Result;
            flowing = null;
            (flowA, flowB) = (flowB, flowA);
        }
        var at = Flow.At(W.Grid, Hero.X, Hero.Z);
        if (flowing != null || flowT > 0 || at == flowAt) return;
        flowAt = at;
        flowT = 0.4;
        double x = Hero.X, z = Hero.Z;
        var buffer = flowB;
        flowing = Task.Run(() => new Flow(W.Footing, buffer, x, z, 260));
    }

    public void Set(Foe e, Es s, double t = 0) { e.State = s; e.T = t; }

    private void Act(Foe e, double dt)
    {
        e.Room = Math.Min(0.12, e.Room + dt / 30);
        e.Bitten -= dt;
        if (e.Burn > 0)
        {
            e.Burn -= dt;
            if ((e.BurnTick -= dt) <= 0)
            {
                e.BurnTick = 0.5;
                Damage(e, e.BurnDps * 0.5, false);
                if (e.Dead) return;
            }
        }
        e.Kx *= Math.Exp(-5 * dt);
        e.Kz *= Math.Exp(-5 * dt);
        e.T -= dt;
        e.Cd -= dt;
        if (e.State == Es.Spawn)
        {
            if (e.T <= 0) Set(e, Es.Move);
            return;
        }
        if (!HeroUp)
        {
            e.State = Es.Idle;
            if (!e.Def.Flying) Settle(e, dt);
            return;
        }
        if (!e.Def.Flying && (e.WayT -= dt) <= 0)
        {
            e.WayT = 0.25;
            if (e.Way is not { } way || e.WayUntil < Time || Fast(way.X - e.P.X, way.Z - e.P.Z) < 1)
            {
                e.Way = W.Open(e.P.X, e.P.Z, Hero.X, Hero.Z) ? null : flow?.Next(W, e.P.X, e.P.Z);
                e.WayUntil = Time + 1.5;
            }
        }
        var slow = W.Rule != "tide" || e.Def.Boss ? 1 : e.Type == "jelly" ? (TideOn == 2 ? 1.25 : 1) : e.Def.Flying || e.P.Y > Tide - 0.4 ? 1 : e.Type == "crab" ? 1.3 : 0.72;
        switch (e.Type)
        {
            case "shade": Brains.Shade(this, e, dt, slow); break;
            case "moth": Brains.Moth(this, e, dt, slow); break;
            case "crab": Brains.Crab(this, e, dt, slow); break;
            case "jelly": Brains.Jelly(this, e, dt, slow); break;
            case "mothqueen": Brains.Queen(this, e, dt, slow); break;
        }
    }

    public void Walk(Foe e, double dx, double dz, double speed, double dt)
    {
        // Кто идёт к игроку, обходит стены; кто кружит и отступает, делает своё.
        if (e.Way is { } w && dx * (Hero.X - e.P.X) + dz * (Hero.Z - e.P.Z) > 0) { dx = w.X - e.P.X; dz = w.Z - e.P.Z; }
        if (Time > e.MarkT)
        {
            if (Time - e.MarkT < 0.2 && Fast(Hero.X - e.P.X, Hero.Z - e.P.Z) > 6 && Fast(e.P.X - e.Mark.X, e.P.Z - e.Mark.Z) < 0.8)
            {
                e.Slip = Time + 0.8;
                e.Phase += Math.PI;
            }
            e.Mark = (e.P.X, e.P.Z);
            e.MarkT = Time + 1;
        }
        if (e.Slip > Time)
        {
            var s = Math.Sin(e.Phase) > 0 ? 1 : -1;
            (dx, dz) = (-dx * 0.5 - dz * s, -dz * 0.5 + dx * s);
        }
        var l = Math.Max(Fast(dx, dz), 1e-6);
        var k = Math.Min(1, 7 * dt);
        e.V.X += (dx / l * speed - e.V.X) * k;
        e.V.Z += (dz / l * speed - e.V.Z) * k;
        Settle(e, dt);
        e.Yaw = DampAngle(e.Yaw, Math.Atan2(dx, dz), 9, dt);
    }

    public void Settle(Foe e, double dt)
    {
        if (e.State is not (Es.Move or Es.Leap or Es.Roll))
        {
            var k = Math.Exp(-9 * dt);
            e.V.X *= k;
            e.V.Z *= k;
        }
        double px = e.P.X, pz = e.P.Z;
        e.P.X += (e.V.X + e.Kx) * dt;
        e.P.Z += (e.V.Z + e.Kz) * dt;
        if (W.Height(e.P.X, e.P.Z) < -6)
        {
            e.P.X = px;
            e.P.Z = pz;
            e.V.X *= -0.3;
            e.V.Z *= -0.3;
        }
        if (W.Resolve(ref e.P, e.Def.R * 0.8, e.Def.H, 0.7))
        {
            var s = Math.Sin(e.Phase + Time * 0.4) > 0 ? 1 : -1;
            var ox = -e.V.Z * s * 0.9 * dt;
            e.P.Z += e.V.X * s * 0.9 * dt;
            e.P.X += ox;
        }
        var g = W.Height(e.P.X, e.P.Z);
        if (e.P.Y > g + 0.05)
        {
            e.V.Y -= 26 * dt;
            e.P.Y = Math.Max(g, e.P.Y + e.V.Y * dt);
        }
        else
        {
            e.P.Y = Math.Min(g, e.P.Y + 16 * dt);
            e.V.Y = 0;
        }
    }

    public void LeapTo(Foe e, V3 p, double time)
    {
        double dx = p.X - e.P.X, dz = p.Z - e.P.Z, k = Math.Min(1 / time, Leap / Math.Max(Fast(dx, dz), 1e-6));
        e.V = new(dx * k, (p.Y - e.P.Y) / time + 13 * time, dz * k);
        e.Yaw = Math.Atan2(e.V.X, e.V.Z);
        Set(e, Es.Leap, time);
        Cue?.Invoke("enemy_leap", e.P);
    }
    public bool FlyLeap(Foe e, double dt)
    {
        e.V.Y -= 26 * dt;
        e.P += new V3(e.V.X + e.Kx, e.V.Y, e.V.Z + e.Kz) * dt;
        W.Resolve(ref e.P, e.Def.R * 0.7, e.Def.H, 0.7);
        var g = W.Height(e.P.X, e.P.Z);
        if (e.P.Y > g || e.V.Y >= 0) return false;
        e.P.Y = g;
        e.V.Y = 0;
        if (g < -8) Kill(e, false);
        return true;
    }
    public V3 Lead(double time) => new(Hero.X + HeroV.X * time * 0.8, Hero.Y, Hero.Z + HeroV.Z * time * 0.8);

    public void Hover(Foe e, double gx, double gy, double gz, double speed, double accel, double dt)
    {
        var d = new V3(gx, gy, gz) - e.P;
        var l = Math.Max(d.Len, 1e-6);
        var s = Math.Min(speed, l * 2.2);
        e.V += (d * (s / l) - e.V) * Math.Min(1, accel * dt);
        e.P += new V3(e.V.X + e.Kx, e.V.Y, e.V.Z + e.Kz) * dt;
        W.Resolve(ref e.P, e.Def.R * 0.7, e.Def.H, 0);
        e.P.Y = Math.Max(e.P.Y, W.Height(e.P.X, e.P.Z) + e.Def.R + 0.4);
    }

    public void Shoot(Foe e, V3 dir, double speed, double home, double r, int color, V3? from = null) =>
        Bolts.Add(new Bolt { P = from ?? e.Center, V = dir * speed, Home = home, R = r, Color = color, Dmg = DmgOut(e) });
    public void Sound(string s, V3 p) => Cue?.Invoke(s, p);
    public void Warn(V3 p, double r, double delay, double dmg, int color, bool big = false) => Teles.Add(new Tele { P = p, R = r, Delay = delay, Dmg = dmg, Color = color, Big = big });

    public V3 Aim(V3 from, double speed, double lead)
    {
        var time = Fast(Hero.X - from.X, Hero.Z - from.Z) / speed * lead;
        return new V3(Hero.X + HeroV.X * time - from.X, Hero.Y + 1 - from.Y, Hero.Z + HeroV.Z * time - from.Z).Norm();
    }

    private void Separate()
    {
        for (var i = 0; i < Foes.Count; i++)
        {
            var a = Foes[i];
            if (a.Def.Boss || a.State is Es.Leap or Es.Roll) continue;
            for (var j = i + 1; j < Foes.Count; j++)
            {
                var b = Foes[j];
                if (b.Def.Boss || b.State is Es.Leap or Es.Roll) continue;
                double dx = b.P.X - a.P.X, dz = b.P.Z - a.P.Z, min = (a.Def.R + b.Def.R) * 1.15;
                if (Math.Abs(dx) > min || Math.Abs(dz) > min || Math.Abs(a.P.Y - b.P.Y) > 2) continue;
                var d = Math.Max(Fast(dx, dz), 0.01);
                if (d >= min) continue;
                double k = (min - d) / d * 0.25, wa = b.Def.R / (a.Def.R + b.Def.R);
                a.P.X -= dx * k * wa;
                a.P.Z -= dz * k * wa;
                b.P.X += dx * k * (1 - wa);
                b.P.Z += dz * k * (1 - wa);
            }
        }
    }
}
