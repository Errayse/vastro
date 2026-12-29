using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Vastro;

public sealed record LandForm(double Amp, double Step, double Freq, double Bump, int Craters);
public sealed record AirDef(double X, double Y, double Size, double Density);
public sealed record DriftDef(string Kind, int Color, int Color2);
public sealed record TintDef(int Low, int High);
public sealed record Biome(string Name, string Subtitle, string Lore, int SkyTop, int SkyMid, int SkyLow, int Aurora, int Fog, double FogDensity,
    int GrassA, int GrassB, int Dirt, int Rock, int RockHi, int Tip, int HemiSky, int HemiGround, int Moon, double MoonIntensity, int Vein, int Bloom,
    DriftDef Drift, TintDef Tint, string[] Trees, string[] Props, int Mote, string[] Landmarks, LandForm Land, double Gravity, AirDef Air, string Ambience, string[] Calls);
public sealed record Level(string Id, int Chapter, string Name, string Lore, string Land, string? Size, string? Relief, string? Paths, string? Trees,
    int? Secrets, string? Mood, string Rule, Dictionary<string, double> Enemies, string[] Events, Biome Look);
public sealed record Weak(double Y, double Z, double R);
public sealed record EnemyDef(string Id, string Name, double Hp, double Speed, double Dmg, double R, double H, Weak Weak, bool Flying, bool Boss, double Xp, int Sparks, double Cost, double MinThreat, int Color);
public sealed record WeaponDef(string Id, string Name, string Tag, string Desc, string Kind, bool Auto, double Dmg, double Rpm, int Mag, double Reload, double Spread, int Pellets,
    double Range, double Falloff, double Crit, int Pierce, double Aoe, double Charge, double Kick, int Color, string Model, double Length);
public sealed record Solid(double R, double H);
public sealed record GameData(string[] Placed, Dictionary<string, Solid> Solid, Dictionary<string, WeaponDef> Weapons, Dictionary<string, EnemyDef> Enemies, Level[] Levels);
public sealed record Reference(string Id, int Seed, uint Sum, int Grid, int Attempt, int Colliders, int Props, int Pois, int Pads, int Islets, int Vents, int Ms);

/// Числа и описания из текущей игры. Их пишет tools/export-data.mjs, руками их не меняют.
public static class Db
{
    private static readonly JsonSerializerOptions Opt = new() { PropertyNameCaseInsensitive = true, UnmappedMemberHandling = JsonUnmappedMemberHandling.Skip };
    public static readonly GameData Game = Read<GameData>("game");
    public static T Read<T>(string name) => JsonSerializer.Deserialize<T>(Godot.FileAccess.GetFileAsString($"res://data/{name}.json"), Opt)!;
    public static Level Level(string id) => Game.Levels.First(l => l.Id == id);
}
