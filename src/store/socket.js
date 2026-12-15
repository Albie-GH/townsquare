import voice from "../voice";
import { playSound } from "../sounds";

// the sound for a death: Execute, Kill reveal (the piano), or none for Mark Dead
// (which also leaves the music playing)
function playDeathSound(player) {
  if (player.deathSound === "silent") return;
  playSound(player.deathSound === "execute" ? "execute" : "death");
}

// A dead player voting yes uses up their one ghost vote, once the hand passes them.
// Voting for a Traveller is free, as in the rules (and as the vote buttons allow).
function spendGhostVote(store, state) {
  const { lockedVote, nomination, votes } = state.session;
  const { players } = state.players;
  if (!nomination || lockedVote < 2 || !players.length) return;
  const nominee = players[nomination[1]];
  if (nominee && nominee.role && nominee.role.team === "traveler") return;
  // the seat the hand just moved past
  const index = (nomination[1] + lockedVote - 1) % players.length;
  const player = players[index];
  if (!player || !player.isDead || player.isVoteless || !votes[index]) return;
  store.commit("players/update", { player, property: "isVoteless", value: true });
}

class LiveSession {
  constructor(store) {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    this._wss =
      process.env.NODE_ENV === "development"
        ? `${proto}://${window.location.host}/session/`
        : "wss://live.clocktower.online:8080/";
    // this._wss = "ws://localhost:8081/"; // uncomment if using local server with NODE_ENV=development
    this._socket = null;
    this._isSpectator = true;
    // co-Storyteller: connected like a player, but gets everything from the Storyteller over voice
    this._coHost = false;
    this._gamestate = [];
    this._store = store;
    this._pingInterval = 30 * 1000; // 30 seconds between pings
    this._pingTimer = null;
    this._reconnectTimer = null;
    this._players = {}; // map of players connected to a session
    this._pings = {}; // map of player IDs to ping
    this._claimNames = new Set(); // playerIds whose seat name came from claiming it
    // reconnect to previous session
    if (this._store.state.session.sessionId) {
      this.connect(this._store.state.session.sessionId);
    }
  }

  /**
   * Open a new session for the passed channel.
   * @param channel
   * @private
   */
  _open(channel) {
    this.disconnect();
    this._socket = new WebSocket(
      this._wss +
        channel +
        "/" +
        (this._isSpectator ? this._store.state.session.playerId : "host")
    );
    this._socket.addEventListener("message", this._handleMessage.bind(this));
    this._socket.onopen = this._onOpen.bind(this);
    this._socket.onclose = err => {
      this._socket = null;
      clearInterval(this._pingTimer);
      this._pingTimer = null;
      if (err.code !== 1000) {
        // connection interrupted, reconnect after 3 seconds
        this._store.commit("session/setReconnecting", true);
        this._reconnectTimer = setTimeout(
          () => this.connect(channel),
          3 * 1000
        );
      } else {
        this._store.commit("session/setSessionId", "");
        if (err.reason) alert(err.reason);
      }
    };
  }

  /**
   * Send a message through the socket.
   * @param command
   * @param params
   * @private
   */
  _send(command, params) {
    if (this._socket && this._socket.readyState === 1) {
      this._socket.send(JSON.stringify([command, params]));
    }
  }

  /**
   * Send a message directly to a single playerId, if provided.
   * Otherwise broadcast it.
   * @param playerId player ID or "host", optional
   * @param command
   * @param params
   * @private
   */
  _sendDirect(playerId, command, params) {
    if (playerId) {
      this._send("direct", { [playerId]: [command, params] });
    } else {
      this._send(command, params);
    }
  }

  /**
   * Open event handler for socket.
   * @private
   */
  _onOpen() {
    if (this._isSpectator) {
      this._sendDirect(
        "host",
        "getGamestate",
        this._store.state.session.playerId
      );
    } else {
      this.sendGamestate();
    }
    // let everyone see your quiz streak again after (re)joining
    if (this._store.state.session.quizStreak) this.sendStreak();
    this._ping();
  }

  /**
   * Send a ping message with player ID and ST flag.
   * @private
   */
  _ping() {
    this._handlePing();
    this._send("ping", [
      this._isSpectator
        ? this._store.state.session.playerId
        : Object.keys(this._players).length,
      "latency"
    ]);
    clearTimeout(this._pingTimer);
    this._pingTimer = setTimeout(this._ping.bind(this), this._pingInterval);
  }

  /**
   * Handle an incoming socket message.
   * @param data
   * @private
   */
  _handleMessage({ data }) {
    let command, params;
    try {
      [command, params] = JSON.parse(data);
    } catch (err) {
      console.log("unsupported socket message", data);
    }
    // the co-Storyteller's Grimoire comes straight from the Storyteller instead
    // (quiz streaks still come from everyone)
    if (this._coHost && command !== "ping" && command !== "streak") return;
    switch (command) {
      case "getGamestate":
        this.sendGamestate(params);
        break;
      case "edition":
        this._updateEdition(params);
        break;
      case "fabled":
        this._updateFabled(params);
        break;
      case "gs":
        this._updateGamestate(params);
        break;
      case "player":
        this._updatePlayer(params);
        break;
      case "claim":
        this._updateSeat(params);
        break;
      case "ping":
        this._handlePing(params);
        break;
      case "nomination":
        if (!this._isSpectator) return;
        if (!params) {
          // create vote history record
          this._store.commit(
            "session/addHistory",
            this._store.state.players.players
          );
        }
        // a nominee was picked: everyone hears it
        if (params) playSound("nominate");
        this._store.commit("session/nomination", { nomination: params });
        break;
      case "swap":
        if (!this._isSpectator) return;
        this._store.commit("players/swap", params);
        break;
      case "move":
        if (!this._isSpectator) return;
        this._store.commit("players/move", params);
        break;
      case "remove":
        if (!this._isSpectator) return;
        this._store.commit("players/remove", params);
        break;
      case "marked":
        if (!this._isSpectator) return;
        this._store.commit("session/setMarkedPlayer", params);
        break;
      case "isNight":
        if (!this._isSpectator) return;
        this._store.commit("toggleNight", params);
        break;
      case "isVoteHistoryAllowed":
        if (!this._isSpectator) return;
        this._store.commit("session/setVoteHistoryAllowed", params);
        this._store.commit("session/clearVoteHistory");
        break;
      case "votingSpeed":
        if (!this._isSpectator) return;
        this._store.commit("session/setVotingSpeed", params);
        break;
      case "clearVoteHistory":
        if (!this._isSpectator) return;
        this._store.commit("session/clearVoteHistory");
        break;
      case "isVoteInProgress":
        if (!this._isSpectator) return;
        this._store.commit("session/setVoteInProgress", params);
        break;
      case "vote":
        this._handleVote(params);
        break;
      case "lock":
        this._handleLock(params);
        break;
      case "bye":
        this._handleBye(params);
        break;
      case "pronouns":
        this._updatePlayerPronouns(params);
        break;
      case "playerName":
        this._updateOwnName(params);
        break;
      case "streak":
        this._updateStreak(params);
        break;
    }
  }

  /**
   * Connect to a new live session, either as host or spectator.
   * Set a unique playerId if there isn't one yet.
   * @param channel
   */
  connect(channel) {
    if (!this._store.state.session.playerId) {
      this._store.commit(
        "session/setPlayerId",
        Math.random()
          .toString(36)
          .substr(2)
      );
    }
    this._pings = {};
    this._store.commit("session/setPlayerCount", 0);
    this._store.commit("session/setPing", 0);
    // the co-Storyteller connects like a player (the session only has one host)
    this._isSpectator =
      this._store.state.session.isSpectator || this._coHost;
    this._open(channel);
  }

  /**
   * Close the current session, if any.
   */
  disconnect() {
    this._pings = {};
    this._store.commit("session/setPlayerCount", 0);
    this._store.commit("session/setPing", 0);
    this._store.commit("session/setReconnecting", false);
    clearTimeout(this._reconnectTimer);
    if (this._socket) {
      if (this._isSpectator) {
        this._sendDirect("host", "bye", this._store.state.session.playerId);
      }
      this._socket.close(1000);
      this._socket = null;
    }
  }

  /**
   * Publish the current gamestate.
   * Optional param to reduce traffic. (send only player data)
   * @param playerId
   * @param isLightweight
   */
  sendGamestate(playerId = "", isLightweight = false) {
    if (this._isSpectator) return;
    this._gamestate = this._store.state.players.players.map(player => ({
      name: player.name,
      id: player.id,
      isDead: player.isDead,
      isVoteless: player.isVoteless,
      pronouns: player.pronouns,
      nameLocked: !!player.nameLocked,
      revealed: player.revealed || "",
      revealedAlignment: player.revealedAlignment || "",
      ...(player.role && player.role.team === "traveler"
        ? { roleId: player.role.id }
        : {})
    }));
    if (isLightweight) {
      this._sendDirect(playerId, "gs", {
        gamestate: this._gamestate,
        isLightweight
      });
    } else {
      const { session, grimoire } = this._store.state;
      const { fabled } = this._store.state.players;
      this.sendEdition(playerId);
      this._sendDirect(playerId, "gs", {
        gamestate: this._gamestate,
        isNight: grimoire.isNight,
        isVoteHistoryAllowed: session.isVoteHistoryAllowed,
        nomination: session.nomination,
        votingSpeed: session.votingSpeed,
        lockedVote: session.lockedVote,
        isVoteInProgress: session.isVoteInProgress,
        markedPlayer: session.markedPlayer,
        fabled: fabled.map(f => (f.isCustom ? f : { id: f.id })),
        streaks: this._allStreaks(),
        ...(session.nomination ? { votes: session.votes } : {})
      });
    }
  }

  /**
   * Update the gamestate based on incoming data.
   * @param data
   * @private
   */
  _updateGamestate(data) {
    if (!this._isSpectator) return;
    const {
      gamestate,
      isLightweight,
      isNight,
      isVoteHistoryAllowed,
      nomination,
      votingSpeed,
      votes,
      lockedVote,
      isVoteInProgress,
      markedPlayer,
      fabled,
      streaks
    } = data;
    const players = this._store.state.players.players;
    // adjust number of players
    if (players.length < gamestate.length) {
      for (let x = players.length; x < gamestate.length; x++) {
        this._store.commit("players/add", gamestate[x].name);
      }
    } else if (players.length > gamestate.length) {
      for (let x = players.length; x > gamestate.length; x--) {
        this._store.commit("players/remove", x - 1);
      }
    }
    // update status for each player
    gamestate.forEach((state, x) => {
      const player = players[x];
      const { roleId } = state;
      // update relevant properties
      ["name", "id", "isDead", "isVoteless", "pronouns", "revealedAlignment", "revealed", "nameLocked"].forEach(property => {
        const value = property === "nameLocked" ? !!state[property] : state[property];
        if (player[property] !== value) {
          this._store.commit("players/update", { player, property, value });
        }
      });
      // roles are special, because of travelers
      if (roleId && player.role.id !== roleId) {
        const role =
          this._store.state.roles.get(roleId) ||
          this._store.getters.rolesJSONbyId.get(roleId);
        if (role) {
          this._store.commit("players/update", {
            player,
            property: "role",
            value: role
          });
        }
      } else if (!roleId && player.role.team === "traveler") {
        this._store.commit("players/update", {
          player,
          property: "role",
          value: {}
        });
      }
    });
    if (!isLightweight) {
      this._store.commit("toggleNight", !!isNight);
      this._store.commit("session/setVoteHistoryAllowed", isVoteHistoryAllowed);
      this._store.commit("session/nomination", {
        nomination,
        votes,
        votingSpeed,
        lockedVote,
        isVoteInProgress
      });
      this._store.commit("session/setMarkedPlayer", markedPlayer);
      if (streaks) this._store.commit("session/setStreaks", streaks);
      this._store.commit("players/setFabled", {
        fabled: fabled.map(f => this._store.state.fabled.get(f.id) || f)
      });
    }
  }

  /**
   * Tell everyone your Character Quiz streak.
   */
  sendStreak() {
    const { playerId, quizStreak } = this._store.state.session;
    if (!playerId) return;
    this._send("streak", [playerId, quizStreak || 0]);
  }

  /**
   * Someone's quiz streak changed.
   * @param playerId
   * @param streak
   * @private
   */
  _updateStreak([playerId, streak] = []) {
    if (!playerId || playerId === this._store.state.session.playerId) return;
    const value = Math.max(0, Math.floor(Number(streak) || 0));
    this._store.commit("session/setStreak", { playerId, streak: value });
  }

  /**
   * Everyone's streaks (including your own), for someone joining.
   * @private
   */
  _allStreaks() {
    const { streaks, playerId, quizStreak } = this._store.state.session;
    const all = {};
    Object.keys(streaks).forEach(id => {
      if (streaks[id]) all[id] = streaks[id];
    });
    if (playerId && quizStreak) all[playerId] = quizStreak;
    return all;
  }

  /**
   * Publish an edition update. ST only
   * @param playerId
   */
  sendEdition(playerId = "") {
    if (this._isSpectator) return;
    const { edition } = this._store.state;
    let roles;
    if (!edition.isOfficial) {
      roles = this._store.getters.customRolesStripped;
    }
    this._sendDirect(playerId, "edition", {
      edition: edition.isOfficial ? { id: edition.id } : edition,
      ...(roles ? { roles } : {})
    });
  }

  /**
   * Update edition and roles for custom editions.
   * @param edition
   * @param roles
   * @private
   */
  _updateEdition({ edition, roles }) {
    if (!this._isSpectator) return;
    this._store.commit("setEdition", edition);
    if (roles) {
      this._store.commit("setCustomRoles", roles);
      if (this._store.state.roles.size !== roles.length) {
        const missing = [];
        roles.forEach(({ id }) => {
          if (!this._store.state.roles.get(id)) {
            missing.push(id);
          }
        });
        alert(
          `This session contains custom characters that can't be found. ` +
            `Please load them before joining! ` +
            `Missing roles: ${missing.join(", ")}`
        );
        this.disconnect();
        this._store.commit("toggleModal", "edition");
      }
    }
  }

  /**
   * Publish a fabled update. ST only
   */
  sendFabled() {
    if (this._isSpectator) return;
    const { fabled } = this._store.state.players;
    this._send(
      "fabled",
      fabled.map(f => (f.isCustom ? f : { id: f.id }))
    );
  }

  /**
   * Update fabled roles.
   * @param fabled
   * @private
   */
  _updateFabled(fabled) {
    if (!this._isSpectator) return;
    this._store.commit("players/setFabled", {
      fabled: fabled.map(f => this._store.state.fabled.get(f.id) || f)
    });
  }

  /**
   * Publish a player update.
   * @param player
   * @param property
   * @param value
   */
  sendPlayer({ player, property, value }) {
    // alignment is the Storyteller's secret, like reminders
    if (
      this._isSpectator ||
      property === "reminders" ||
      property === "alignment"
    )
      return;
    const index = this._store.state.players.players.indexOf(player);
    if (property === "role") {
      if (value.team && value.team === "traveler") {
        // update local gamestate to remember this player as a traveler
        this._gamestate[index].roleId = value.id;
        this._send("player", {
          index,
          property,
          value: value.id
        });
      } else if (this._gamestate[index].roleId) {
        // player was previously a traveler
        delete this._gamestate[index].roleId;
        this._send("player", { index, property, value: "" });
      }
    } else {
      this._send("player", { index, property, value });
    }
  }

  /**
   * Update a player based on incoming data. Player only.
   * @param index
   * @param property
   * @param value
   * @private
   */
  _updatePlayer({ index, property, value, alignment }) {
    if (!this._isSpectator) return;
    const player = this._store.state.players.players[index];
    if (!player) return;
    // special case where a player stops being a traveler
    if (property === "role") {
      if (!value && player.role.team === "traveler") {
        // reset to an unknown role
        this._store.commit("players/update", {
          player,
          property: "role",
          value: {}
        });
      } else {
        // load role, first from session, the global, then fail gracefully
        const role =
          this._store.state.roles.get(value) ||
          this._store.getters.rolesJSONbyId.get(value) ||
          {};
        this._store.commit("players/update", {
          player,
          property: "role",
          value: role
        });
        // your character's good / evil version, when the Storyteller sent one
        if (alignment === "good" || alignment === "evil") {
          this._store.commit("players/update", {
            player,
            property: "alignment",
            value: alignment
          });
        }
      }
    } else {
      // someone just died: everyone hears it
      if (property === "isDead" && value === true && !player.isDead) {
        playDeathSound(player);
      }
      // just update the player otherwise
      this._store.commit("players/update", { player, property, value });
    }
  }

  /**
   * Publish a player pronouns update
   * @param player
   * @param value
   * @param isFromSockets
   */
  sendPlayerPronouns({ player, value, isFromSockets }) {
    //send pronoun only for the seated player or storyteller
    //Do not re-send pronoun data for an update that was recieved from the sockets layer
    if (
      isFromSockets ||
      (this._isSpectator && this._store.state.session.playerId !== player.id)
    )
      return;
    const index = this._store.state.players.players.indexOf(player);
    this._send("pronouns", [index, value]);
  }

  /**
   * A seated player renames themselves: the Storyteller applies it to their seat
   * (which then goes out to everyone as a normal player update).
   * @param name
   */
  sendOwnName(name) {
    if (!this._isSpectator || this._coHost) return;
    const playerId = this._store.state.session.playerId;
    const index = this._store.state.players.players.findIndex(p => p.id === playerId);
    if (index < 0) return;
    this._send("playerName", [index, playerId, name]);
  }

  /**
   * Storyteller: a player renamed themselves (only their own seat counts)
   * @private
   */
  _updateOwnName([index, playerId, name]) {
    if (this._isSpectator) return;
    const player = this._store.state.players.players[index];
    const clean = typeof name === "string" ? name.trim().slice(0, 30) : "";
    if (!player || !playerId || player.id !== playerId || !clean) return;
    if (player.nameLocked) return; // the Storyteller locked their name
    this._store.commit("players/update", { player, property: "name", value: clean });
  }

  /**
   * Update a pronouns based on incoming data.
   * @param index
   * @param value
   * @private
   */
  _updatePlayerPronouns([index, value]) {
    const player = this._store.state.players.players[index];

    this._store.commit("players/update", {
      player,
      property: "pronouns",
      value,
      isFromSockets: true
    });
  }

  /**
   * Handle a ping message by another player / storyteller
   * @param playerIdOrCount
   * @param latency
   * @private
   */
  _handlePing([playerIdOrCount = 0, latency] = []) {
    const now = new Date().getTime();
    if (!this._isSpectator) {
      // remove players that haven't sent a ping in twice the timespan
      for (let player in this._players) {
        if (now - this._players[player] > this._pingInterval * 2) {
          delete this._players[player];
          delete this._pings[player];
        }
      }
      // remove claimed seats from players that are no longer connected
      this._store.state.players.players.forEach(player => {
        if (player.id && !this._players[player.id]) {
          this._store.commit("players/update", {
            player,
            property: "id",
            value: ""
          });
        }
      });
      // store new player data
      if (playerIdOrCount) {
        this._players[playerIdOrCount] = now;
        const ping = parseInt(latency, 10);
        if (ping && ping > 0 && ping < 30 * 1000) {
          // ping to Players
          this._pings[playerIdOrCount] = ping;
          const pings = Object.values(this._pings);
          this._store.commit(
            "session/setPing",
            Math.round(pings.reduce((a, b) => a + b, 0) / pings.length)
          );
        }
      }
    } else if (latency) {
      // ping to ST
      this._store.commit("session/setPing", parseInt(latency, 10));
    }
    // update player count
    if (!this._isSpectator || playerIdOrCount) {
      this._store.commit(
        "session/setPlayerCount",
        this._isSpectator ? playerIdOrCount : Object.keys(this._players).length
      );
    }
  }

  /**
   * Handle a player leaving the sessions. ST only
   * @param playerId
   * @private
   */
  _handleBye(playerId) {
    if (this._isSpectator) return;
    delete this._players[playerId];
    this._store.commit(
      "session/setPlayerCount",
      Object.keys(this._players).length
    );
  }

  /**
   * Claim a seat, needs to be confirmed by the Storyteller.
   * Seats already occupied can't be claimed.
   * @param seat either -1 to vacate or the index of the seat claimed
   */
  claimSeat(seat) {
    if (!this._isSpectator) return;
    const players = this._store.state.players.players;
    if (players.length > seat && (seat < 0 || !players[seat].id)) {
      const name = seat >= 0 ? this._store.state.session.claimName : "";
      this._send("claim", [seat, this._store.state.session.playerId, name]);
    }
  }

  /**
   * Update a player id associated with that seat.
   * @param index seat index or -1
   * @param value playerId to add / remove
   * @private
   */
  _updateSeat([index, value, name]) {
    if (this._isSpectator) return;
    const property = "id";
    const players = this._store.state.players.players;
    // ignore claims on a seat somebody else already holds
    const target = index >= 0 ? players[index] : null;
    if (target && target.id && target.id !== value) return;
    // remove previous seat
    const oldIndex = players.findIndex(({ id }) => id === value);
    if (oldIndex >= 0 && oldIndex !== index) {
      this._store.commit("players/update", {
        player: players[oldIndex],
        property,
        value: ""
      });
      // a name the player typed in when claiming goes back to [empty] with the seat
      if (this._claimNames.has(value)) {
        this._store.commit("players/update", {
          player: players[oldIndex],
          property: "name",
          value: ""
        });
      }
    }
    this._claimNames.delete(value);
    // add playerId (and name, for an empty seat) to new seat
    if (index >= 0) {
      const player = players[index];
      if (!player) return;
      const cleanName = typeof name === "string" ? name.trim().slice(0, 30) : "";
      if (cleanName && !player.name) {
        this._store.commit("players/update", {
          player,
          property: "name",
          value: cleanName
        });
        this._claimNames.add(value);
      }
      this._store.commit("players/update", { player, property, value });
    }
    // update player session list as if this was a ping
    this._handlePing([true, value, 0]);
  }

  /**
   * Distribute player roles to all seated players in a direct message.
   * This will be split server side so that each player only receives their own (sub)message.
   */
  distributeRoles() {
    if (this._isSpectator) return;
    const message = {};
    this._store.state.players.players.forEach((player, index) => {
      if (player.id && player.role) {
        message[player.id] = this._roleMessage(player, index);
      }
    });
    if (Object.keys(message).length) {
      this._send("direct", message);
    }
  }

  /**
   * Send one seat's character to the player sitting there. ST only
   * @param index seat
   */
  sendRole(index) {
    if (this._isSpectator) return;
    const player = this._store.state.players.players[index];
    if (!player || !player.id || !player.role || !player.role.id) return;
    this._send("direct", { [player.id]: this._roleMessage(player, index) });
  }

  /**
   * The message giving a player their character, with its good/evil version
   * when the Storyteller changed it.
   * @private
   */
  _roleMessage(player, index) {
    return [
      "player",
      {
        index,
        property: "role",
        value: player.role.id,
        ...(player.role.id && player.alignment
          ? { alignment: player.alignment }
          : {})
      }
    ];
  }

  /**
   * A player nomination. ST only
   * This also syncs the voting speed to the players.
   * Payload can be an object with {nomination} property or just the nomination itself, or undefined.
   * @param payload [nominator, nominee]|{nomination}
   */
  nomination(payload) {
    if (this._isSpectator) return;
    const nomination = payload ? payload.nomination || payload : payload;
    const players = this._store.state.players.players;
    if (
      !nomination ||
      (players.length > nomination[0] && players.length > nomination[1])
    ) {
      this.setVotingSpeed(this._store.state.session.votingSpeed);
      this._send("nomination", nomination);
    }
  }

  /**
   * Set the isVoteInProgress status. ST only
   */
  setVoteInProgress() {
    if (this._isSpectator) return;
    this._send("isVoteInProgress", this._store.state.session.isVoteInProgress);
  }

  /**
   * Send the isNight status. ST only
   */
  setIsNight() {
    if (this._isSpectator) return;
    this._send("isNight", this._store.state.grimoire.isNight);
  }

  /**
   * Send the isVoteHistoryAllowed state. ST only
   */
  setVoteHistoryAllowed() {
    if (this._isSpectator) return;
    this._send(
      "isVoteHistoryAllowed",
      this._store.state.session.isVoteHistoryAllowed
    );
  }

  /**
   * Send the voting speed. ST only
   * @param votingSpeed voting speed in seconds, minimum 1
   */
  setVotingSpeed(votingSpeed) {
    if (this._isSpectator) return;
    if (votingSpeed) {
      this._send("votingSpeed", votingSpeed);
    }
  }

  /**
   * Set which player is on the block. ST only
   * @param playerIndex, player id or -1 for empty
   */
  setMarked(playerIndex) {
    if (this._isSpectator) return;
    this._send("marked", playerIndex);
  }

  /**
   * Clear the vote history for everyone. ST only
   */
  clearVoteHistory() {
    if (this._isSpectator) return;
    this._send("clearVoteHistory");
  }

  /**
   * Send a vote. Player or ST
   * @param index Seat of the player
   * @param sync Flag whether to sync this vote with others or not
   */
  vote([index]) {
    const player = this._store.state.players.players[index];
    if (
      this._store.state.session.playerId === player.id ||
      !this._isSpectator
    ) {
      // send vote only if it is your own vote or you are the storyteller
      this._send("vote", [
        index,
        this._store.state.session.votes[index],
        !this._isSpectator
      ]);
    }
  }

  /**
   * Handle an incoming vote, but only if it is from ST or unlocked.
   * @param index
   * @param vote
   * @param fromST
   */
  _handleVote([index, vote, fromST]) {
    const { session, players } = this._store.state;
    const playerCount = players.players.length;
    const indexAdjusted =
      (index - 1 + playerCount - session.nomination[1]) % playerCount;
    if (fromST || indexAdjusted >= session.lockedVote - 1) {
      this._store.commit("session/vote", [index, vote]);
    }
  }

  /**
   * Lock a vote. ST only
   */
  lockVote() {
    if (this._isSpectator) return;
    const { lockedVote, votes, nomination } = this._store.state.session;
    const { players } = this._store.state.players;
    const index = (nomination[1] + lockedVote - 1) % players.length;
    this._send("lock", [this._store.state.session.lockedVote, votes[index]]);
  }

  /**
   * Update vote lock and the locked vote, if it differs. Player only
   * @param lock
   * @param vote
   * @private
   */
  _handleLock([lock, vote]) {
    if (!this._isSpectator) return;
    this._store.commit("session/lockVote", lock);
    if (lock > 1) {
      const { lockedVote, nomination } = this._store.state.session;
      const { players } = this._store.state.players;
      const index = (nomination[1] + lockedVote - 1) % players.length;
      if (this._store.state.session.votes[index] !== vote) {
        this._store.commit("session/vote", [index, vote]);
      }
    }
  }

  /**
   * Swap two player seats. ST only
   * @param payload
   */
  swapPlayer(payload) {
    if (this._isSpectator) return;
    this._send("swap", payload);
  }

  /**
   * Move a player to another seat. ST only
   * @param payload
   */
  movePlayer(payload) {
    if (this._isSpectator) return;
    this._send("move", payload);
  }

  /**
   * Remove a player. ST only
   * @param payload
   */
  removePlayer(payload) {
    if (this._isSpectator) return;
    this._send("remove", payload);
  }
}

export default store => {
  // setup
  const session = new LiveSession(store);

  // The Storyteller sent you the demon bluffs: fill the Other Characters tray
  voice.onBluffs = roles => {
    store.commit("players/setBluff");
    for (let i = 0; i < 3; i++) {
      const sent = roles[i];
      const role = sent
        ? store.state.roles.get(sent.id) ||
          store.getters.rolesJSONbyId.get(sent.id) ||
          (sent.isCustom ? sent : {})
        : {};
      store.commit("players/setBluff", { index: i, role });
    }
  };

  // The Storyteller sent you the Grimoire (the Spy): copy over every seat's
  // character and reminder tokens
  voice.onGrimoire = seats => {
    const players = store.state.players.players;
    seats.forEach((seat, index) => {
      const player = players[index];
      if (!player || !seat) return;
      // the real character goes on the seat; a seat without one keeps your own guess
      const sent = seat.role;
      const role = sent
        ? store.state.roles.get(sent.id) ||
          store.getters.rolesJSONbyId.get(sent.id) ||
          (sent.isCustom ? sent : null)
        : null;
      if (role) {
        store.commit("players/update", { player, property: "role", value: role });
        if (seat.alignment) {
          store.commit("players/update", { player, property: "alignment", value: seat.alignment });
        }
      }
      // the Storyteller's reminders are added to your own. One you already have
      // isn't added again, so sending the Grimoire twice doesn't double them up.
      const mine = [...(player.reminders || [])];
      const unmatched = [...mine];
      const added = [];
      (seat.reminders || []).forEach(r => {
        const i = unmatched.findIndex(m => m.role === r.role && m.name === r.name);
        if (i >= 0) unmatched.splice(i, 1);
        else added.push(r);
      });
      if (added.length) {
        store.commit("players/update", {
          player,
          property: "reminders",
          value: [...mine, ...added]
        });
      }
    });
  };

  // ---- co-Storyteller: both Storytellers keep the same Grimoire ----
  // Grimoire changes (players, characters, reminders, bluffs, fabled, script) go across as
  // a snapshot; voting and night changes are replayed as the same mutation. The Storyteller
  // passes everything on to the players as usual, the co-Storyteller sends nothing to them.
  const sync = { applying: false, timer: null };
  const canSync = () =>
    voice.state.isHost &&
    !!voice.state.cohostPlayerId &&
    !!store.state.session.sessionId &&
    !store.state.session.isSpectator;

  const SNAPSHOT = new Set([
    "players/update",
    "players/add",
    "players/remove",
    "players/swap",
    "players/move",
    "players/set",
    "players/clear",
    "players/setBluff",
    "players/setLunaticBluff",
    "players/setFabled",
    "setEdition",
    "setCustomRoles"
  ]);
  // what to send for each replayed mutation (undefined payloads are made explicit,
  // so a "toggle" lands the same way on the other side)
  const REPLAY = {
    "session/nomination": p => p,
    "session/setNomination": p => p,
    "session/setVoteInProgress": p => p,
    "session/voteSync": (p, s) => [p[0], !!s.session.votes[p[0]]],
    "session/vote": (p, s) => [p[0], !!s.session.votes[p[0]]],
    "session/lockVote": (p, s) => s.session.lockedVote,
    "session/setVotingSpeed": p => p,
    "session/clearVoteHistory": () => null,
    "session/setVoteHistoryAllowed": p => p,
    "session/setMarkedPlayer": p => p,
    "session/addHistory": () => null,
    "session/distributeRoles": p => p,
    toggleNight: (p, s) => !!s.grimoire.isNight
  };

  const roleRef = role =>
    !role || !role.id ? {} : role.isCustom ? role : { id: role.id };
  const findRole = ref => {
    if (!ref || !ref.id) return {};
    return (
      store.state.roles.get(ref.id) ||
      store.getters.rolesJSONbyId.get(ref.id) ||
      store.state.fabled.get(ref.id) ||
      (ref.isCustom ? ref : {})
    );
  };
  const editionRef = () => {
    const { edition } = store.state;
    return {
      edition: edition.isOfficial ? { id: edition.id } : edition,
      roles: edition.isOfficial ? null : store.getters.customRolesStripped
    };
  };
  const snapshot = () => {
    const { players, bluffs, lunaticBluffs, fabled } = store.state.players;
    return {
      ...editionRef(),
      players: players.map(p => ({
        name: p.name,
        id: p.id,
        role: roleRef(p.role),
        reminders: p.reminders || [],
        isDead: !!p.isDead,
        isVoteless: !!p.isVoteless,
        pronouns: p.pronouns || "",
        nameLocked: !!p.nameLocked,
        revealed: p.revealed || "",
        revealedAlignment: p.revealedAlignment || "",
        alignment: p.alignment || ""
      })),
      bluffs: bluffs.map(roleRef),
      lunaticBluffs: lunaticBluffs.map(roleRef),
      fabled: fabled.map(roleRef)
    };
  };
  const sendSnapshot = () => {
    clearTimeout(sync.timer);
    sync.timer = setTimeout(() => {
      if (canSync()) voice.sendStSync({ kind: "snap", snap: snapshot() });
    }, 60);
  };
  const sendFull = () => {
    const { session, grimoire } = store.state;
    voice.sendStSync({
      kind: "full",
      snap: snapshot(),
      session: {
        nomination: session.nomination,
        votes: session.votes,
        lockedVote: session.lockedVote,
        votingSpeed: session.votingSpeed,
        isVoteInProgress: session.isVoteInProgress,
        markedPlayer: session.markedPlayer,
        isVoteHistoryAllowed: session.isVoteHistoryAllowed,
        isNight: !!grimoire.isNight
      }
    });
  };
  // only commits what actually differs, so the Storyteller only passes on real changes
  const applySnapshot = snap => {
    if (!snap || !Array.isArray(snap.players)) return;
    const mine = editionRef();
    if (
      JSON.stringify(mine.edition) !== JSON.stringify(snap.edition) ||
      JSON.stringify(mine.roles) !== JSON.stringify(snap.roles)
    ) {
      store.commit("setEdition", snap.edition);
      if (snap.roles) store.commit("setCustomRoles", snap.roles);
    }
    const players = store.state.players.players;
    while (players.length < snap.players.length) {
      store.commit("players/add", "");
    }
    while (players.length > snap.players.length) {
      store.commit("players/remove", players.length - 1);
    }
    snap.players.forEach((sent, index) => {
      const player = players[index];
      const update = (property, value) =>
        store.commit("players/update", { player, property, value });
      ["name", "id", "isDead", "isVoteless", "pronouns", "revealedAlignment", "revealed", "nameLocked"].forEach(
        property => {
          if ((player[property] || "") !== (sent[property] || "")) {
            update(property, sent[property]);
          }
        }
      );
      if ((player.role.id || "") !== (sent.role.id || "")) {
        update("role", findRole(sent.role));
      }
      // after the role, which puts the side back to the character's own
      if ((player.alignment || "") !== (sent.alignment || "")) {
        update("alignment", sent.alignment || "");
      }
      if (JSON.stringify(player.reminders) !== JSON.stringify(sent.reminders)) {
        update("reminders", sent.reminders);
      }
    });
    const ids = list => JSON.stringify(list.map(r => (r && r.id) || ""));
    const bluffs = snap.bluffs || [];
    if (ids(store.state.players.bluffs) !== ids(bluffs)) {
      store.commit("players/setBluff");
      bluffs.forEach((role, index) =>
        store.commit("players/setBluff", { index, role: findRole(role) })
      );
    }
    const lunaticBluffs = snap.lunaticBluffs || [];
    if (ids(store.state.players.lunaticBluffs) !== ids(lunaticBluffs)) {
      store.commit("players/setLunaticBluff");
      lunaticBluffs.forEach((role, index) =>
        store.commit("players/setLunaticBluff", { index, role: findRole(role) })
      );
    }
    const fabled = snap.fabled || [];
    if (ids(store.state.players.fabled) !== ids(fabled)) {
      store.commit("players/setFabled", {
        fabled: fabled.map(f => store.state.fabled.get(f.id) || f)
      });
    }
  };
  const applySession = s => {
    if (!s) return;
    store.commit("session/nomination", {
      nomination: s.nomination,
      votes: s.votes,
      votingSpeed: s.votingSpeed,
      lockedVote: s.lockedVote,
      isVoteInProgress: s.isVoteInProgress
    });
    store.commit("session/setMarkedPlayer", s.markedPlayer);
    store.commit("session/setVoteHistoryAllowed", s.isVoteHistoryAllowed);
    store.commit("toggleNight", !!s.isNight);
  };

  voice.onStSync = data => {
    if (!canSync()) return;
    sync.applying = true;
    try {
      if (data.kind === "hello") {
        // the co-Storyteller just arrived: send them the whole Grimoire
        if (!store.state.session.isCoHost) sendFull();
      } else if (data.kind === "snap") {
        applySnapshot(data.snap);
      } else if (data.kind === "full") {
        applySnapshot(data.snap);
        applySession(data.session);
      } else if (data.kind === "m" && REPLAY[data.type]) {
        const payload =
          data.type === "session/addHistory"
            ? store.state.players.players
            : data.payload === null
            ? undefined
            : data.payload;
        store.commit(data.type, payload);
      }
    } catch (e) {
      console.warn("Storyteller sync failed", e);
    } finally {
      sync.applying = false;
    }
  };

  // You became (or stopped being) the co-Storyteller
  voice.onCohost = isMe => {
    const playerId = store.state.session.playerId;
    if (isMe) {
      session._coHost = true;
      store.commit("session/setCoHost", true);
      store.commit("session/setSpectator", false);
      voice.sendStSync({ kind: "hello" });
    } else if (store.state.session.isCoHost) {
      // back to being a player: forget the Grimoire and ask for the public one
      session._coHost = false;
      store.commit("session/setCoHost", false);
      store.commit("session/setSpectator", true);
      store.dispatch("players/clearRoles");
      session._sendDirect("host", "getGamestate", playerId);
    }
  };

  // Voice starts automatically with the live session
  const joinVoice = async ({
    session: { sessionId, isSpectator, isCoHost, playerId }
  }) => {
    const name = isSpectator ? await voice.askName() : "Storyteller";
    // the session may have changed while the name was being typed
    if (store.state.session.sessionId !== sessionId) return;
    voice.join(sessionId, name, playerId, !isSpectator && !isCoHost);
  };
  // the constructor reconnects to a stored session without a mutation
  if (store.state.session.sessionId) joinVoice(store.state);
  // a reloaded player (restored before this listens) starts with it off too
  store.commit("toggleNightOrder", !store.state.session.isSpectator);

  let nightMuteTimer = null; // mutes everyone a few seconds after night falls

  // listen to mutations
  let lastNomination = ""; // the nominee the Storytellers last heard the piano for
  store.subscribe(({ type, payload }, state) => {
    if (!sync.applying && canSync()) {
      if (SNAPSHOT.has(type)) sendSnapshot();
      else if (REPLAY[type]) {
        const value = REPLAY[type](payload, state);
        voice.sendStSync({
          kind: "m",
          type,
          payload: value === undefined ? null : value
        });
      }
    }
    switch (type) {
      case "session/setSessionId":
        // a new session starts without a co-Storyteller
        session._coHost = false;
        if (state.session.isCoHost) store.commit("session/setCoHost", false);
        if (state.session.sessionId) {
          session.connect(state.session.sessionId);
          voice.leave(); // switching sessions: drop the old voice room first
          joinVoice(state);
        } else {
          window.location.hash = "";
          session.disconnect();
          voice.leave();
        }
        break;
      case "session/claimSeat":
        session.claimSeat(payload);
        break;
      case "session/renameSelf":
        session.sendOwnName(payload);
        break;
      // the night order on the seats starts on for Storytellers, off for players
      // (either can still switch it in the menu)
      case "session/setSpectator":
        store.commit("toggleNightOrder", !payload);
        break;
      case "session/sendRole":
        session.sendRole(payload);
        break;
      case "session/setQuizStreak":
        session.sendStreak();
        break;
      case "session/distributeRoles":
        if (payload) {
          session.distributeRoles();
        }
        break;
      case "session/nomination":
      case "session/setNomination":
        // the Storytellers hear a new nominee too (players get it with the message)
        if (type === "session/nomination" && !state.session.isSpectator) {
          const nomination = payload ? payload.nomination || payload : null;
          const key = nomination ? nomination.join(",") : "";
          if (key && key !== lastNomination) playSound("nominate");
          lastNomination = key;
        }
        session.nomination(payload);
        break;
      case "session/setVoteInProgress":
        session.setVoteInProgress(payload);
        break;
      case "session/voteSync":
        session.vote(payload);
        break;
      case "session/lockVote":
        session.lockVote();
        // the Storyteller's grimoire spends the ghost vote of a dead player whose
        // "yes" the clock hand just locked (the other Storyteller gets the update)
        if (!state.session.isSpectator && !sync.applying) spendGhostVote(store, state);
        break;
      case "session/setVotingSpeed":
        session.setVotingSpeed(payload);
        break;
      case "session/clearVoteHistory":
        session.clearVoteHistory();
        break;
      case "session/setVoteHistoryAllowed":
        session.setVoteHistoryAllowed();
        break;
      case "toggleNight":
        session.setIsNight();
        // night falls: the bell rings, and 5 seconds later everyone is muted
        // (time to say goodnight); day breaks: unmute everyone straight away
        if (!state.session.isSpectator && !sync.applying) {
          clearTimeout(nightMuteTimer);
          if (state.grimoire.isNight) {
            nightMuteTimer = setTimeout(() => {
              if (store.state.grimoire.isNight) voice.setAllMuted(true);
            }, 5000);
          } else {
            voice.setAllMuted(false);
          }
          // keep the shared phase in step (dusk is only left by going to night)
          if (state.grimoire.isNight) voice.setPhase("night");
          else if (voice.state.phase === "night") voice.setPhase("day");
        }
        break;
      case "setEdition":
        session.sendEdition();
        break;
      case "players/setFabled":
        session.sendFabled();
        break;
      case "session/setMarkedPlayer":
        session.setMarked(payload);
        break;
      case "players/swap":
        session.swapPlayer(payload);
        break;
      case "players/move":
        session.movePlayer(payload);
        break;
      case "players/remove":
        session.removePlayer(payload);
        break;
      case "players/set":
      case "players/clear":
      case "players/add":
        session.sendGamestate("", true);
        break;
      case "players/update":
        // the Storyteller marked someone dead
        if (
          !state.session.isSpectator &&
          payload.property === "isDead" &&
          payload.value === true
        ) {
          playDeathSound(payload.player);
        }
        if (payload.property === "pronouns") {
          session.sendPlayerPronouns(payload);
        } else {
          session.sendPlayer(payload);
        }
        break;
    }
  });

  // check for session Id in hash
  const sessionId = window.location.hash.substr(1);
  if (sessionId) {
    store.commit("session/setSpectator", true);
    store.commit("session/setSessionId", sessionId);
    store.commit("toggleGrimoire", false);
  }
};
