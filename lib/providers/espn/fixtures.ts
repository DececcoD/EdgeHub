/**
 * Trimmed copies of REAL ESPN scoreboard events fetched 2026-12-05 (only the
 * fields lib/providers/espn/types.ts reads were kept). Not hand-written:
 * regenerate from a live response if the endpoint shape changes.
 */
import type { RawEspnEvent } from "./types";

export const ESPN_FIXTURES: Record<"nflFinal" | "nflScheduled" | "nbaFinal" | "mlbScheduled", RawEspnEvent> = {
  "nflFinal": {
    "id": "401873096",
    "date": "2026-12-04T01:15Z",
    "name": "Kansas City Chiefs at Los Angeles Rams",
    "status": {
      "displayClock": "0:00",
      "period": 4,
      "type": {
        "id": "3",
        "name": "STATUS_FINAL",
        "state": "post",
        "completed": true,
        "description": "Final",
        "detail": "Final",
        "shortDetail": "Final"
      }
    },
    "competitions": [
      {
        "id": "401873096",
        "date": "2026-12-04T01:15Z",
        "status": {
          "clock": 0,
          "displayClock": "0:00",
          "period": 4,
          "type": {
            "id": "3",
            "name": "STATUS_FINAL",
            "state": "post",
            "completed": true,
            "description": "Final",
            "detail": "Final",
            "shortDetail": "Final"
          }
        },
        "venue": {
          "fullName": "SoFi Stadium"
        },
        "competitors": [
          {
            "id": "14",
            "homeAway": "home",
            "winner": false,
            "score": "10",
            "team": {
              "id": "14",
              "displayName": "Los Angeles Rams",
              "location": "Los Angeles",
              "name": "Rams",
              "abbreviation": "LAR"
            }
          },
          {
            "id": "12",
            "homeAway": "away",
            "winner": true,
            "score": "17",
            "team": {
              "id": "12",
              "displayName": "Kansas City Chiefs",
              "location": "Kansas City",
              "name": "Chiefs",
              "abbreviation": "KC"
            }
          }
        ],
        "leaders": [
          {
            "name": "passingYards",
            "displayName": "Passing Leader",
            "leaders": [
              {
                "displayValue": "28/43, 315 YDS, 2 INT",
                "value": 315,
                "athlete": {
                  "id": "3139477",
                  "displayName": "Patrick Mahomes"
                }
              }
            ]
          },
          {
            "name": "rushingYards",
            "displayName": "Rushing Leader",
            "leaders": [
              {
                "displayValue": "19 CAR, 107 YDS",
                "value": 107,
                "athlete": {
                  "id": "4429096",
                  "displayName": "Blake Corum"
                }
              }
            ]
          }
        ]
      }
    ]
  },
  "nflScheduled": {
    "id": "401873098",
    "date": "2026-12-06T18:00Z",
    "name": "Detroit Lions at Atlanta Falcons",
    "status": {
      "displayClock": "0:00",
      "period": 0,
      "type": {
        "id": "1",
        "name": "STATUS_SCHEDULED",
        "state": "pre",
        "completed": false,
        "description": "Scheduled",
        "detail": "Sun, December 6th at 1:00 PM EST",
        "shortDetail": "12/6 - 1:00 PM EST"
      }
    },
    "competitions": [
      {
        "id": "401873098",
        "date": "2026-12-06T18:00Z",
        "status": {
          "clock": 0,
          "displayClock": "0:00",
          "period": 0,
          "type": {
            "id": "1",
            "name": "STATUS_SCHEDULED",
            "state": "pre",
            "completed": false,
            "description": "Scheduled",
            "detail": "Sun, December 6th at 1:00 PM EST",
            "shortDetail": "12/6 - 1:00 PM EST"
          }
        },
        "venue": {
          "fullName": "Mercedes-Benz Stadium"
        },
        "competitors": [
          {
            "id": "1",
            "homeAway": "home",
            "score": "0",
            "team": {
              "id": "1",
              "displayName": "Atlanta Falcons",
              "location": "Atlanta",
              "name": "Falcons",
              "abbreviation": "ATL"
            },
            "leaders": [
              {
                "name": "passingLeader",
                "displayName": "Passing Leader",
                "leaders": [
                  {
                    "displayValue": "161/263, 1905 YDS, 10 TD, 10 INT",
                    "value": 1905,
                    "athlete": {
                      "id": "4360423",
                      "displayName": "Michael Penix Jr."
                    }
                  }
                ]
              },
              {
                "name": "rushingLeader",
                "displayName": "Rushing Leader",
                "leaders": [
                  {
                    "displayValue": "212 CAR, 1102 YDS, 7 TD",
                    "value": 1102,
                    "athlete": {
                      "id": "4430807",
                      "displayName": "Bijan Robinson"
                    }
                  }
                ]
              }
            ]
          },
          {
            "id": "8",
            "homeAway": "away",
            "score": "0",
            "team": {
              "id": "8",
              "displayName": "Detroit Lions",
              "location": "Detroit",
              "name": "Lions",
              "abbreviation": "DET"
            },
            "leaders": [
              {
                "name": "passingLeader",
                "displayName": "Passing Leader",
                "leaders": [
                  {
                    "displayValue": "250/368, 3029 YDS, 21 TD, 5 INT",
                    "value": 3029,
                    "athlete": {
                      "id": "3046779",
                      "displayName": "Jared Goff"
                    }
                  }
                ]
              },
              {
                "name": "rushingLeader",
                "displayName": "Rushing Leader",
                "leaders": [
                  {
                    "displayValue": "243 CAR, 1303 YDS, 16 TD",
                    "value": 1303,
                    "athlete": {
                      "id": "4429795",
                      "displayName": "Jahmyr Gibbs"
                    }
                  }
                ]
              }
            ]
          }
        ],
        "leaders": [
          {
            "name": "passingYards",
            "displayName": "Passing Leader",
            "leaders": [
              {
                "displayValue": "3029 YDS, 21 TD, 5 INT",
                "value": 3029,
                "athlete": {
                  "id": "3046779",
                  "displayName": "Jared Goff"
                }
              }
            ]
          },
          {
            "name": "rushingYards",
            "displayName": "Rushing Leader",
            "leaders": [
              {
                "displayValue": "243 CAR, 1303 YDS, 16 TD",
                "value": 1303,
                "athlete": {
                  "id": "4429795",
                  "displayName": "Jahmyr Gibbs"
                }
              }
            ]
          }
        ]
      }
    ]
  },
  "nbaFinal": {
    "id": "401909450",
    "date": "2026-12-05T00:00Z",
    "name": "Philadelphia 76ers at Atlanta Hawks",
    "status": {
      "displayClock": "0.0",
      "period": 4,
      "type": {
        "id": "3",
        "name": "STATUS_FINAL",
        "state": "post",
        "completed": true,
        "description": "Final",
        "detail": "Final",
        "shortDetail": "Final"
      }
    },
    "competitions": [
      {
        "id": "401909450",
        "date": "2026-12-05T00:00Z",
        "status": {
          "clock": 0,
          "displayClock": "0.0",
          "period": 4,
          "type": {
            "id": "3",
            "name": "STATUS_FINAL",
            "state": "post",
            "completed": true,
            "description": "Final",
            "detail": "Final",
            "shortDetail": "Final"
          }
        },
        "venue": {
          "fullName": "State Farm Arena"
        },
        "competitors": [
          {
            "id": "1",
            "homeAway": "home",
            "winner": true,
            "score": "107",
            "team": {
              "id": "1",
              "displayName": "Atlanta Hawks",
              "location": "Atlanta",
              "name": "Hawks",
              "abbreviation": "ATL"
            },
            "leaders": [
              {
                "name": "points",
                "displayName": "Points",
                "leaders": [
                  {
                    "displayValue": "23",
                    "value": 23,
                    "athlete": {
                      "id": "4701230",
                      "displayName": "Jalen Johnson"
                    }
                  }
                ]
              },
              {
                "name": "rebounds",
                "displayName": "Rebounds",
                "leaders": [
                  {
                    "displayValue": "10",
                    "value": 10,
                    "athlete": {
                      "id": "4869342",
                      "displayName": "Dyson Daniels"
                    }
                  }
                ]
              }
            ]
          },
          {
            "id": "20",
            "homeAway": "away",
            "winner": false,
            "score": "98",
            "team": {
              "id": "20",
              "displayName": "Philadelphia 76ers",
              "location": "Philadelphia",
              "name": "76ers",
              "abbreviation": "PHI"
            },
            "leaders": [
              {
                "name": "points",
                "displayName": "Points",
                "leaders": [
                  {
                    "displayValue": "28",
                    "value": 28,
                    "athlete": {
                      "id": "1966",
                      "displayName": "LeBron James"
                    }
                  }
                ]
              },
              {
                "name": "rebounds",
                "displayName": "Rebounds",
                "leaders": [
                  {
                    "displayValue": "7",
                    "value": 7,
                    "athlete": {
                      "id": "3059318",
                      "displayName": "Joel Embiid"
                    }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  },
  "mlbScheduled": {
    "id": "401917876",
    "date": "2027-02-19T05:00Z",
    "name": "Cleveland Guardians at Cincinnati Reds",
    "status": {
      "displayClock": "0:00",
      "period": 1,
      "type": {
        "id": "1",
        "name": "STATUS_SCHEDULED",
        "state": "pre",
        "completed": false,
        "description": "Scheduled",
        "detail": "Scheduled",
        "shortDetail": "TBD"
      }
    },
    "competitions": [
      {
        "id": "401917876",
        "date": "2027-02-19T05:00Z",
        "status": {
          "clock": 0,
          "displayClock": "0:00",
          "period": 1,
          "type": {
            "id": "1",
            "name": "STATUS_SCHEDULED",
            "state": "pre",
            "completed": false,
            "description": "Scheduled",
            "detail": "Scheduled",
            "shortDetail": "TBD"
          }
        },
        "venue": {
          "fullName": "Goodyear Ballpark"
        },
        "competitors": [
          {
            "id": "17",
            "homeAway": "home",
            "score": "0",
            "team": {
              "id": "17",
              "displayName": "Cincinnati Reds",
              "location": "Cincinnati",
              "name": "Reds",
              "abbreviation": "CIN"
            }
          },
          {
            "id": "5",
            "homeAway": "away",
            "score": "0",
            "team": {
              "id": "5",
              "displayName": "Cleveland Guardians",
              "location": "Cleveland",
              "name": "Guardians",
              "abbreviation": "CLE"
            }
          }
        ]
      }
    ]
  }
};
