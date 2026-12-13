module.exports = store => {
  // This game's data (the Grimoire, bluffs, script, session and seat) lives in
  // sessionStorage: it survives a reload but goes when the tab is closed, so old
  // games don't pile up in the browser. Settings and names stay in localStorage.
  const game = window.sessionStorage;
  const GAME_KEYS = [
    "roles",
    "edition",
    "bluffs",
    "lunaticBluffs",
    "fabled",
    "players",
    "session",
    "playerId"
  ];
  // move a game saved by an older version over once, then forget it here
  GAME_KEYS.forEach(key => {
    const old = localStorage.getItem(key);
    if (old === null) return;
    if (game.getItem(key) === null) game.setItem(key, old);
    localStorage.removeItem(key);
  });

  const updatePagetitle = isPublic =>
    (document.title = `Blood on the Clocktower ${
      isPublic ? "Town Square" : "Grimoire"
    }`);

  // initialize data
  if (localStorage.getItem("background")) {
    store.commit("setBackground", localStorage.background);
  }
  if (localStorage.getItem("muted")) {
    store.commit("toggleMuted", true);
  }
  if (localStorage.getItem("static")) {
    store.commit("toggleStatic", true);
  }
  if (localStorage.getItem("imageOptIn")) {
    store.commit("toggleImageOptIn", true);
  }
  if (localStorage.getItem("zoom")) {
    store.commit("setZoom", parseFloat(localStorage.getItem("zoom")));
  }
  // the grimoire is shown by default; only a choice to hide it is remembered
  localStorage.removeItem("isGrimoire"); // old setting, from when hidden was the default
  if (localStorage.getItem("grimoireHidden")) {
    store.commit("toggleGrimoire", true);
  }
  updatePagetitle(store.state.grimoire.isPublic);
  if (game.roles !== undefined) {
    store.commit("setCustomRoles", JSON.parse(game.roles));
    store.commit("setEdition", { id: "custom" });
  }
  if (game.edition !== undefined) {
    // this will initialize state.roles for official editions
    store.commit("setEdition", JSON.parse(game.edition));
  }
  if (game.bluffs !== undefined) {
    JSON.parse(game.bluffs).forEach((role, index) => {
      store.commit("players/setBluff", {
        index,
        role: store.state.roles.get(role) || {}
      });
    });
  }
  if (game.lunaticBluffs !== undefined) {
    JSON.parse(game.lunaticBluffs).forEach((role, index) => {
      store.commit("players/setLunaticBluff", {
        index,
        role: store.state.roles.get(role) || {}
      });
    });
  }
  if (game.fabled !== undefined) {
    store.commit("players/setFabled", {
      fabled: JSON.parse(game.fabled).map(
        fabled => store.state.fabled.get(fabled.id) || fabled
      )
    });
  }
  if (game.players) {
    store.commit(
      "players/set",
      JSON.parse(game.players).map(player => ({
        ...player,
        role:
          store.state.roles.get(player.role) ||
          store.getters.rolesJSONbyId.get(player.role) ||
          {}
      }))
    );
  }
  /**** Session related data *****/
  if (game.getItem("playerId")) {
    store.commit("session/setPlayerId", game.getItem("playerId"));
  }
  if (game.getItem("quizStreak")) {
    store.commit("session/setQuizStreak", Number(game.getItem("quizStreak")) || 0);
  }
  if (game.getItem("session") && !window.location.hash.substr(1)) {
    const [spectator, sessionId] = JSON.parse(game.getItem("session"));
    store.commit("session/setSpectator", spectator);
    store.commit("session/setSessionId", sessionId);
  }

  // listen to mutations
  store.subscribe(({ type, payload }, state) => {
    switch (type) {
      case "toggleGrimoire":
        if (state.grimoire.isPublic) {
          localStorage.setItem("grimoireHidden", 1);
        } else {
          localStorage.removeItem("grimoireHidden");
        }
        updatePagetitle(state.grimoire.isPublic);
        break;
      case "setBackground":
        if (payload) {
          localStorage.setItem("background", payload);
        } else {
          localStorage.removeItem("background");
        }
        break;
      case "toggleMuted":
        if (state.grimoire.isMuted) {
          localStorage.setItem("muted", 1);
        } else {
          localStorage.removeItem("muted");
        }
        break;
      case "toggleStatic":
        if (state.grimoire.isStatic) {
          localStorage.setItem("static", 1);
        } else {
          localStorage.removeItem("static");
        }
        break;
      case "toggleImageOptIn":
        if (state.grimoire.isImageOptIn) {
          localStorage.setItem("imageOptIn", 1);
        } else {
          localStorage.removeItem("imageOptIn");
        }
        break;
      case "setZoom":
        if (payload !== 0) {
          localStorage.setItem("zoom", payload);
        } else {
          localStorage.removeItem("zoom");
        }
        break;
      case "setEdition":
        game.setItem("edition", JSON.stringify(payload));
        if (state.edition.isOfficial) {
          game.removeItem("roles");
        }
        break;
      case "setCustomRoles":
        if (!payload.length) {
          game.removeItem("roles");
        } else {
          game.setItem("roles", JSON.stringify(payload));
        }
        break;
      case "players/setBluff":
        game.setItem("bluffs",
          JSON.stringify(state.players.bluffs.map(({ id }) => id))
        );
        break;
      case "players/setLunaticBluff":
        game.setItem("lunaticBluffs",
          JSON.stringify(state.players.lunaticBluffs.map(r => (r && r.id) || ""))
        );
        break;
      case "players/setFabled":
        game.setItem("fabled",
          JSON.stringify(
            state.players.fabled.map(fabled =>
              fabled.isCustom ? fabled : { id: fabled.id }
            )
          )
        );
        break;
      case "players/add":
      case "players/update":
      case "players/remove":
      case "players/clear":
      case "players/set":
      case "players/swap":
      case "players/move":
        if (state.players.players.length) {
          game.setItem("players",
            JSON.stringify(
              state.players.players.map(player => ({
                ...player,
                // simplify the stored data
                role: player.role.id || {}
              }))
            )
          );
        } else {
          game.removeItem("players");
        }
        break;
      case "session/setSessionId":
        if (payload) {
          game.setItem("session",
            JSON.stringify([state.session.isSpectator, payload])
          );
        } else {
          game.removeItem("session");
        }
        break;
      case "session/setQuizStreak":
        if (payload) {
          game.setItem("quizStreak", payload);
        } else {
          game.removeItem("quizStreak");
        }
        break;
      case "session/setPlayerId":
        if (payload) {
          game.setItem("playerId", payload);
        } else {
          game.removeItem("playerId");
        }
        break;
    }
  });
};
