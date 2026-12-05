/**
 * Static reference catalog - PRD Decision Log: MVP leagues NFL/NBA/MLB/NHL,
 * MVP books FanDuel/DraftKings/BetMGM/Caesars.
 *
 * Full league rosters (124 teams), seeded into Postgres by prisma/seed.ts
 * and used by real-mode identity resolution (lib/ingest/identity.ts matches
 * a provider's team name against `${city} ${name}`). Generated 2026-12-05
 * from ESPN's /teams endpoint and cross-checked against The Odds API's
 * /participants list for all four leagues - the two providers agree on
 * every name except the three listed in `aliases`, which seed.ts writes as
 * ProviderMapping rows so both spellings resolve to the same team.
 * Previously this held a 6-8 team "representative subset", so real
 * ingestion could resolve only ~2 of 46 real games.
 *
 * Keys of teams that existed before the expansion were kept unchanged (e.g.
 * "NYK", where ESPN says "NY") so existing Team rows are updated in place,
 * not duplicated. New teams use ESPN's abbreviation.
 *
 * The mock data layer still builds its slate from the original subset only
 * (MOCK_SLATE_TEAM_KEYS) so mock mode, its seeded RNG output, and every
 * test built on it are unchanged.
 */

export interface LeagueDef {
  key: "nfl" | "nba" | "mlb" | "nhl";
  name: string;
  sportKey: "football" | "basketball" | "baseball" | "hockey";
  /** city may be "" (the Athletics have no city in either provider's naming). */
  teams: { key: string; name: string; city: string; aliases?: string[] }[];
}

export const LEAGUES: LeagueDef[] = [
  {
    key: "nfl",
    name: "NFL",
    sportKey: "football",
    teams: [
      { key: "ARI", name: "Cardinals", city: "Arizona" },
      { key: "ATL", name: "Falcons", city: "Atlanta" },
      { key: "BAL", name: "Ravens", city: "Baltimore" },
      { key: "BUF", name: "Bills", city: "Buffalo" },
      { key: "CAR", name: "Panthers", city: "Carolina" },
      { key: "CHI", name: "Bears", city: "Chicago" },
      { key: "CIN", name: "Bengals", city: "Cincinnati" },
      { key: "CLE", name: "Browns", city: "Cleveland" },
      { key: "DAL", name: "Cowboys", city: "Dallas" },
      { key: "DEN", name: "Broncos", city: "Denver" },
      { key: "DET", name: "Lions", city: "Detroit" },
      { key: "GB", name: "Packers", city: "Green Bay" },
      { key: "HOU", name: "Texans", city: "Houston" },
      { key: "IND", name: "Colts", city: "Indianapolis" },
      { key: "JAX", name: "Jaguars", city: "Jacksonville" },
      { key: "KC", name: "Chiefs", city: "Kansas City" },
      { key: "LV", name: "Raiders", city: "Las Vegas" },
      { key: "LAC", name: "Chargers", city: "Los Angeles" },
      { key: "LAR", name: "Rams", city: "Los Angeles" },
      { key: "MIA", name: "Dolphins", city: "Miami" },
      { key: "MIN", name: "Vikings", city: "Minnesota" },
      { key: "NE", name: "Patriots", city: "New England" },
      { key: "NO", name: "Saints", city: "New Orleans" },
      { key: "NYG", name: "Giants", city: "New York" },
      { key: "NYJ", name: "Jets", city: "New York" },
      { key: "PHI", name: "Eagles", city: "Philadelphia" },
      { key: "PIT", name: "Steelers", city: "Pittsburgh" },
      { key: "SF", name: "49ers", city: "San Francisco" },
      { key: "SEA", name: "Seahawks", city: "Seattle" },
      { key: "TB", name: "Buccaneers", city: "Tampa Bay" },
      { key: "TEN", name: "Titans", city: "Tennessee" },
      { key: "WSH", name: "Commanders", city: "Washington" }
    ]
  },
  {
    key: "nba",
    name: "NBA",
    sportKey: "basketball",
    teams: [
      { key: "ATL", name: "Hawks", city: "Atlanta" },
      { key: "BOS", name: "Celtics", city: "Boston" },
      { key: "BKN", name: "Nets", city: "Brooklyn" },
      { key: "CHA", name: "Hornets", city: "Charlotte" },
      { key: "CHI", name: "Bulls", city: "Chicago" },
      { key: "CLE", name: "Cavaliers", city: "Cleveland" },
      { key: "DAL", name: "Mavericks", city: "Dallas" },
      { key: "DEN", name: "Nuggets", city: "Denver" },
      { key: "DET", name: "Pistons", city: "Detroit" },
      { key: "GS", name: "Warriors", city: "Golden State" },
      { key: "HOU", name: "Rockets", city: "Houston" },
      { key: "IND", name: "Pacers", city: "Indiana" },
      { key: "LAC", name: "Clippers", city: "Los Angeles", aliases: ["LA Clippers"] },
      { key: "LAL", name: "Lakers", city: "Los Angeles" },
      { key: "MEM", name: "Grizzlies", city: "Memphis" },
      { key: "MIA", name: "Heat", city: "Miami" },
      { key: "MIL", name: "Bucks", city: "Milwaukee" },
      { key: "MIN", name: "Timberwolves", city: "Minnesota" },
      { key: "NO", name: "Pelicans", city: "New Orleans" },
      { key: "NYK", name: "Knicks", city: "New York" },
      { key: "OKC", name: "Thunder", city: "Oklahoma City" },
      { key: "ORL", name: "Magic", city: "Orlando" },
      { key: "PHI", name: "76ers", city: "Philadelphia" },
      { key: "PHX", name: "Suns", city: "Phoenix" },
      { key: "POR", name: "Trail Blazers", city: "Portland" },
      { key: "SAC", name: "Kings", city: "Sacramento" },
      { key: "SA", name: "Spurs", city: "San Antonio" },
      { key: "TOR", name: "Raptors", city: "Toronto" },
      { key: "UTAH", name: "Jazz", city: "Utah" },
      { key: "WSH", name: "Wizards", city: "Washington" }
    ]
  },
  {
    key: "mlb",
    name: "MLB",
    sportKey: "baseball",
    teams: [
      { key: "ARI", name: "Diamondbacks", city: "Arizona" },
      { key: "ATH", name: "Athletics", city: "" },
      { key: "ATL", name: "Braves", city: "Atlanta" },
      { key: "BAL", name: "Orioles", city: "Baltimore" },
      { key: "BOS", name: "Red Sox", city: "Boston" },
      { key: "CHC", name: "Cubs", city: "Chicago" },
      { key: "CHW", name: "White Sox", city: "Chicago" },
      { key: "CIN", name: "Reds", city: "Cincinnati" },
      { key: "CLE", name: "Guardians", city: "Cleveland" },
      { key: "COL", name: "Rockies", city: "Colorado" },
      { key: "DET", name: "Tigers", city: "Detroit" },
      { key: "HOU", name: "Astros", city: "Houston" },
      { key: "KC", name: "Royals", city: "Kansas City" },
      { key: "LAA", name: "Angels", city: "Los Angeles" },
      { key: "LAD", name: "Dodgers", city: "Los Angeles" },
      { key: "MIA", name: "Marlins", city: "Miami" },
      { key: "MIL", name: "Brewers", city: "Milwaukee" },
      { key: "MIN", name: "Twins", city: "Minnesota" },
      { key: "NYM", name: "Mets", city: "New York" },
      { key: "NYY", name: "Yankees", city: "New York" },
      { key: "PHI", name: "Phillies", city: "Philadelphia" },
      { key: "PIT", name: "Pirates", city: "Pittsburgh" },
      { key: "SD", name: "Padres", city: "San Diego" },
      { key: "SF", name: "Giants", city: "San Francisco" },
      { key: "SEA", name: "Mariners", city: "Seattle" },
      { key: "STL", name: "Cardinals", city: "St. Louis" },
      { key: "TB", name: "Rays", city: "Tampa Bay" },
      { key: "TEX", name: "Rangers", city: "Texas" },
      { key: "TOR", name: "Blue Jays", city: "Toronto" },
      { key: "WSH", name: "Nationals", city: "Washington" }
    ]
  },
  {
    key: "nhl",
    name: "NHL",
    sportKey: "hockey",
    teams: [
      { key: "ANA", name: "Ducks", city: "Anaheim" },
      { key: "BOS", name: "Bruins", city: "Boston" },
      { key: "BUF", name: "Sabres", city: "Buffalo" },
      { key: "CGY", name: "Flames", city: "Calgary" },
      { key: "CAR", name: "Hurricanes", city: "Carolina" },
      { key: "CHI", name: "Blackhawks", city: "Chicago" },
      { key: "COL", name: "Avalanche", city: "Colorado" },
      { key: "CBJ", name: "Blue Jackets", city: "Columbus" },
      { key: "DAL", name: "Stars", city: "Dallas" },
      { key: "DET", name: "Red Wings", city: "Detroit" },
      { key: "EDM", name: "Oilers", city: "Edmonton" },
      { key: "FLA", name: "Panthers", city: "Florida" },
      { key: "LA", name: "Kings", city: "Los Angeles" },
      { key: "MIN", name: "Wild", city: "Minnesota" },
      { key: "MTL", name: "Canadiens", city: "Montreal", aliases: ["Montréal Canadiens"] },
      { key: "NSH", name: "Predators", city: "Nashville" },
      { key: "NJ", name: "Devils", city: "New Jersey" },
      { key: "NYI", name: "Islanders", city: "New York" },
      { key: "NYR", name: "Rangers", city: "New York" },
      { key: "OTT", name: "Senators", city: "Ottawa" },
      { key: "PHI", name: "Flyers", city: "Philadelphia" },
      { key: "PIT", name: "Penguins", city: "Pittsburgh" },
      { key: "SJ", name: "Sharks", city: "San Jose" },
      { key: "SEA", name: "Kraken", city: "Seattle" },
      { key: "STL", name: "Blues", city: "St. Louis", aliases: ["St Louis Blues"] },
      { key: "TB", name: "Lightning", city: "Tampa Bay" },
      { key: "TOR", name: "Maple Leafs", city: "Toronto" },
      { key: "UTAH", name: "Mammoth", city: "Utah" },
      { key: "VAN", name: "Canucks", city: "Vancouver" },
      { key: "VGK", name: "Golden Knights", city: "Vegas" },
      { key: "WSH", name: "Capitals", city: "Washington" },
      { key: "WPG", name: "Jets", city: "Winnipeg" }
    ]
  }
];

/**
 * The original representative subset, in its original order (order matters:
 * lib/mock/store.ts shuffles it with a seeded RNG, so changing it would
 * change every mock event).
 */
export const MOCK_SLATE_TEAM_KEYS: Record<LeagueDef["key"], string[]> = {
  nfl: ["BAL", "BUF", "KC", "SF", "PHI", "DAL", "GB", "DET"],
  nba: ["BOS", "DEN", "MIL", "LAL", "PHX", "NYK", "DAL", "MIN"],
  mlb: ["LAD", "NYY", "ATL", "HOU", "PHI", "BAL"],
  nhl: ["COL", "FLA", "EDM", "TOR", "NYR", "VGK"]
};

/** Teams the mock slate uses for a league, in MOCK_SLATE_TEAM_KEYS order. */
export function mockSlateTeams(league: LeagueDef): LeagueDef["teams"] {
  return MOCK_SLATE_TEAM_KEYS[league.key].map((key) => {
    const team = league.teams.find((t) => t.key === key);
    if (!team) throw new Error(`Mock slate team "${key}" missing from the ${league.key} catalog.`);
    return team;
  });
}

export interface SportsbookDef {
  key: "fanduel" | "draftkings" | "betmgm" | "caesars";
  name: string;
}

export const SPORTSBOOKS: SportsbookDef[] = [
  { key: "fanduel", name: "FanDuel" },
  { key: "draftkings", name: "DraftKings" },
  { key: "betmgm", name: "BetMGM" },
  { key: "caesars", name: "Caesars" }
];
