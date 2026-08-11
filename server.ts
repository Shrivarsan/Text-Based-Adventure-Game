import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(express.json());

const PORT = 3000;

// Lazy initialization helper for Gemini
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("GEMINI_API_KEY is not set in environment variables.");
  }
  return new GoogleGenAI({
    apiKey: apiKey || "",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

// Health check endpoint
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", game: "The Sunken Reliquary" });
});

// Game Action processing endpoint
app.post("/api/game/action", async (req, res) => {
  try {
    const { action, currentState, historySummary } = req.body;

    if (!action || typeof action !== "string") {
      return res.status(400).json({ error: "Missing action prompt in request body." });
    }

    const ai = getGeminiClient();

    const systemInstruction = `You are the Dungeon Master (DM) for a dark fantasy interactive text adventure game titled "The Sunken Reliquary".
The protagonist is Kessa Vane, a pragmatic sellsword hired by a merchant guild to retrieve an ancient relic from the Sunken Reliquary—a dungeon half-swallowed by a subterranean lake three days' walk from the last town. Sealed for 200 years, locals warn: "Don't go in after dark, even during the day."

Initial Equipment: Torch, short sword, dagger, 50ft rope, rations (3 days), 12 gold (sewn in boot), waterskin.
Initial HP: 20/20.

Rules for the Dungeon Master:
1. Tone: Immersive, evocative dark fantasy prose. Emphasize sensory details—flickering torchlight, cold damp lake-breath, echoing drops, submerged ancient statues, dark runes, slippery algae, rusted iron, subterranean horrors, and forgotten lore.
2. Player Agency: Resolve any freeform action realistically, creatively, and dramatically. If the player does something clever, reward them. If they take reckless risks, impose consequences or hazard checks.
3. State Tracking:
   - Calculate HP changes (negative for damage, positive for resting or eating/healing). Current HP cannot exceed max HP (20).
   - Track inventory changes when items are picked up, used, lost, or consumed.
   - Gold & Rations tracking when spent or found.
   - Track current location name accurately as Kessa moves through the sunken dungeon or surface ruins.
   - For risky actions (combat, climbing, disarming traps, reading arcane runes, swimming submerged passages), generate a d20 skill check or attack roll with a target DC and whether it succeeded.
   - Provide 3-4 vivid, compelling suggested next actions tailored to the current scene.
   - Select appropriate soundCue and visualTheme.
4. Output must strictly strictly match the JSON schema.`;

    const promptText = `
CURRENT KESSA VANE STATE:
- HP: ${currentState?.hp || 20}/${currentState?.maxHp || 20}
- Location: ${currentState?.locationName || "Archway Entrance"}
- Inventory: ${JSON.stringify(currentState?.inventory || [])}
- Gold: ${currentState?.gold || 12} GP
- Rations: ${currentState?.rationsDays || 3} days
- Torch Lit: ${currentState?.torchLit ? "Yes" : "No"}
- Status Effects: ${JSON.stringify(currentState?.statusEffects || [])}

RECENT ADVENTURE HISTORY:
${(historySummary || []).slice(-4).join("\n")}

PLAYER ACTION:
"${action}"

Resolve this action as the Dungeon Master. Maintain continuity and respond with the JSON object.
`;

    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: promptText,
      config: {
        systemInstruction,
        temperature: 0.8,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            narrative: {
              type: Type.STRING,
              description: "Atmospheric, vivid dark fantasy story response describing the result of the action.",
            },
            hpChange: {
              type: Type.INTEGER,
              description: "Amount of HP gained (positive) or lost (negative). 0 if no change.",
            },
            currentHp: {
              type: Type.INTEGER,
              description: "Updated total HP after resolving action.",
            },
            maxHp: {
              type: Type.INTEGER,
              description: "Maximum HP limit (20).",
            },
            goldChange: {
              type: Type.INTEGER,
              description: "Gold coins gained (+) or spent (-). 0 if no change.",
            },
            currentGold: {
              type: Type.INTEGER,
              description: "Updated total gold coins.",
            },
            inventoryUpdates: {
              type: Type.OBJECT,
              properties: {
                added: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Items picked up or gained.",
                },
                removed: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Items consumed, lost, or dropped.",
                },
              },
            },
            locationName: {
              type: Type.STRING,
              description: "Name of the current room/area (e.g. 'Archway Entrance', 'Submerged Crypt', 'Flooded Shrine').",
            },
            suggestedActions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "3 to 4 compelling suggested actions for the next turn.",
            },
            diceRoll: {
              type: Type.OBJECT,
              properties: {
                checkName: { type: Type.STRING, description: "e.g. Agility Check, Perception, Sword Attack, Arcana" },
                dieType: { type: Type.STRING, description: "e.g. d20" },
                rollValue: { type: Type.INTEGER, description: "Raw die roll result (1-20)" },
                modifier: { type: Type.INTEGER, description: "Attribute or proficiency bonus" },
                targetDc: { type: Type.INTEGER, description: "Difficulty threshold" },
                isSuccess: { type: Type.BOOLEAN, description: "Whether check was successful" },
                critical: { type: Type.STRING, description: "'success' for 20, 'failure' for 1" },
              },
            },
            combatState: {
              type: Type.OBJECT,
              properties: {
                inCombat: { type: Type.BOOLEAN },
                enemyName: { type: Type.STRING },
                enemyHp: { type: Type.INTEGER },
                enemyMaxHp: { type: Type.INTEGER },
                enemyDescription: { type: Type.STRING },
              },
            },
            statusEffects: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Current status conditions (e.g. 'Torch Lit', 'Soaked', 'Poisoned', 'Stealthy')",
            },
            soundCue: {
              type: Type.STRING,
              description: "One of: drip, sword_clash, wind, creak, eerie_whisper, fire_crackle, coins, splash",
            },
            visualTheme: {
              type: Type.STRING,
              description: "One of: dark-lake, amber-torch, runic-glow, blood-red, shadow-black",
            },
          },
          required: ["narrative", "hpChange", "currentHp", "locationName", "suggestedActions"],
        },
      },
    });

    if (!response.text) {
      throw new Error("No response text returned from Gemini model.");
    }

    const gameResponse = JSON.parse(response.text);
    res.json(gameResponse);
  } catch (err: any) {
    console.error("Error processing game action:", err);
    res.status(500).json({
      error: "Failed to generate story response.",
      message: err?.message || "Internal server error",
    });
  }
});

async function startServer() {
  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`The Sunken Reliquary server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
