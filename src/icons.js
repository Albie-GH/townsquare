// Character icons. Most characters have a good (_g) and an evil (_e) version:
// Townsfolk and Outsiders show good by default, Minions and Demons evil, and a
// player's alignment (set by the Storyteller) picks the other one. Travellers
// have a neutral version until they're given an alignment.
import rolesJSON from "./roles.json";
import fabledJSON from "./fabled.json";

const icons = require.context("./assets/icons", false, /\.(webp|png)$/);
const available = new Set(icons.keys());
const teamById = new Map(
  [...rolesJSON, ...fabledJSON].map(role => [role.id, role.team])
);
const EVIL_TEAMS = ["minion", "demon"];

/**
 * The alignment a character starts with: "good", "evil", or "" for Travellers
 * and Fabled.
 */
export function defaultAlignment(role = {}) {
  const team = role.team || teamById.get(role.id);
  if (team === "townsfolk" || team === "outsider") return "good";
  if (EVIL_TEAMS.includes(team)) return "evil";
  return "";
}

/**
 * The icon URL for a character.
 * @param role a role, or { id, imageAlt, team }
 * @param alignment "good", "evil" or "" for the character's own default
 */
export function roleIcon(role = {}, alignment = "") {
  const id = role.imageAlt || role.id;
  if (!id) return "";
  const side = alignment || defaultAlignment(role);
  const tries = [];
  if (side) tries.push(`${id}_${side[0]}.webp`);
  tries.push(`${id}.webp`, `${id}_g.webp`, `${id}.png`, "custom.webp");
  const found = tries.find(file => available.has("./" + file));
  return found ? icons("./" + found) : "";
}
