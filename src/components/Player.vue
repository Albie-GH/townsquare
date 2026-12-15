<template>
  <li
    :style="zoom"
    :class="{ 'menu-open': isMenuOpen || isTokenMenuOpen || isDeathMenuOpen }"
  >
    <div
      ref="player"
      class="player"
      :class="[
        {
          dead: player.isDead,
          marked: session.markedPlayer === index,
          'no-vote': player.isVoteless,
          you: session.sessionId && player.id && player.id === session.playerId,
          'vote-yes': session.votes[index],
          'vote-lock': voteLocked,
          'ghost-vote': usingGhostVote,
          speaking,
          'muted-talking': isYou && voice.mutedTalking,
          'token-clickable': tokenClickable,
          'hand-up': handUp,
          'has-mic': showMic,
          'out-of-room': outOfRoom,
          revealed: !!player.revealed,
          'needs-role': needsRole,
          'revealed-twist': isTwist
        },
        player.role.team
      ]"
    >
      <div class="shroud" @click="toggleStatus()"></div>
      <div class="life" @click="toggleStatus()"></div>
      <!-- Storyteller: how they die (only the sound differs; Mark Dead is silent) -->
      <transition name="fold">
        <ul class="menu death-menu" v-if="isDeathMenuOpen">
          <li @click="kill('execute')">
            <font-awesome-icon icon="skull" />Execute
          </li>
          <li @click="kill('reveal')">
            <font-awesome-icon icon="book-dead" />Kill reveal
          </li>
          <li @click="kill('silent')">
            <font-awesome-icon icon="skull" />Mark Dead
          </li>
        </ul>
      </transition>

      <div
        class="night-order first"
        v-if="nightOrder.get(player).first && grimoire.isNightOrder"
      >
        <em>{{ nightOrder.get(player).first }}.</em>
        <span v-if="player.role.firstNightReminder">{{
          player.role.firstNightReminder
        }}</span>
      </div>
      <div
        class="night-order other"
        v-if="nightOrder.get(player).other && grimoire.isNightOrder"
      >
        <em>{{ nightOrder.get(player).other }}.</em>
        <span v-if="player.role.otherNightReminder">{{
          player.role.otherNightReminder
        }}</span>
      </div>

      <Token
        :role="player.role"
        :alignment="player.alignment || ''"
        @set-role="onTokenClick"
      />
      <!-- you're in town: which room this player is off in (below the shroud) -->
      <div class="room-label" v-if="inRoomLabel">{{ inRoomLabel }}</div>
      <!-- spectators: an empty seat's portrait says "Claim Seat" on hover, one click takes it -->
      <div class="claim-label" v-if="quickClaim">Claim Seat</div>
      <!-- End of Game: like hiding the grimoire, the portrait and the revealed
           role are two sides of a card, and "Reveal as Drunk" / "Reveal as Lunatic"
           turns it once more -->
      <template v-if="showReveal">
        <Token
          class="reveal-face role"
          :role="roleFaceRole || {}"
          :alignment="revealSide"
          @set-role="onTokenClick"
        />
        <Token
          class="reveal-face twist"
          :role="twistRole || {}"
          :alignment="revealSide"
          @set-role="onTokenClick"
        />
      </template>
      <div class="speaking-ring"></div>
      <div class="speaking-ring muted-ring"></div>
      <!-- on your own seat it's there (hidden) with your hand down too, so hovering
           your portrait previews raising it -->
      <transition name="hand-lower">
        <div
          class="hand-raised"
          v-if="handUp || canRaiseHand"
          :class="{ preview: !handUp }"
          :title="handUp ? 'Hand raised' : ''"
        >
          <font-awesome-icon icon="hand-paper" />
        </div>
      </transition>

      <!-- Overlay icons -->
      <div class="overlay">
        <font-awesome-icon
          icon="hand-paper"
          class="vote"
          title="Hand UP"
          @click="vote()"
        />
        <font-awesome-icon
          icon="times"
          class="vote"
          title="Hand DOWN"
          @click="vote()"
        />
        <font-awesome-icon
          icon="times-circle"
          class="cancel"
          title="Cancel"
          @click="cancel()"
        />
        <font-awesome-icon
          icon="exchange-alt"
          class="swap"
          @click="swapPlayer(player)"
          title="Swap seats with this player"
        />
        <font-awesome-icon
          icon="redo-alt"
          class="move"
          @click="movePlayer(player)"
          title="Move player to this seat"
        />
        <font-awesome-icon
          icon="hand-point-right"
          class="nominate"
          @click="nominatePlayer(player)"
          title="Nominate this player"
        />
      </div>

      <!-- Claimed seat icon -->
      <font-awesome-icon
        icon="chair"
        v-if="player.id && session.sessionId"
        class="seat"
        :class="{ highlight: session.isRolesDistributed }"
      />

      <!-- Ghost vote icon -->
      <font-awesome-icon
        icon="vote-yea"
        class="has-vote"
        v-if="player.isDead && !player.isVoteless"
        @click="updatePlayer('isVoteless', true)"
        title="Ghost vote"
      />

      <!-- On block icon -->
      <div class="marked">
        <font-awesome-icon icon="skull" />
      </div>
      <div
        class="name"
        @click="isMenuOpen = !isMenuOpen; isTokenMenuOpen = false; isDeathMenuOpen = false"
        :class="{ active: isMenuOpen }"
      >
        <span :class="{ empty: !player.name }">{{
          player.name || "[empty]"
        }}</span>
        <b
          class="streak-badge"
          v-if="streak"
          :title="`Character Quiz streak: ${streak}`"
          >x{{ streak }}</b
        >
        <font-awesome-icon icon="venus-mars" v-if="player.pronouns" />
        <div class="pronouns" v-if="player.pronouns">
          <span>{{ player.pronouns }}</span>
        </div>
      </div>

      <!-- Your own mute toggle, only on your seat -->
      <div
        class="mic-toggle"
        v-if="showMic"
        :class="{ muted: isMuted, locked: micLocked && isYou, readonly: !isYou }"
        @click.stop="isYou && toggleMic()"
      >
        <font-awesome-icon
          :icon="isMuted ? 'microphone-slash' : 'microphone'"
        />
        <div class="tip">{{ micTitle }}</div>
      </div>

      <!-- Menu for another player's character circle (players only) -->
      <transition name="fold">
        <ul class="menu token-menu" v-if="isTokenMenuOpen">
          <template v-if="!session.isSpectator">
            <li @click="startWhisper" v-if="canWhisper">
              <font-awesome-icon icon="comments" />{{
                myPrivateRoom ? "Add to Storyteller Room" : "Private chat"
              }}
            </li>
            <li @click="startPublicChat" v-if="canWhisper && !myPrivateRoom">
              <font-awesome-icon icon="comments" />Public Chat
            </li>
            <li @click="removeFromRoom" v-if="canRemoveFromRoom">
              <font-awesome-icon icon="sign-out-alt" />Remove from Storyteller Room
            </li>
            <li class="spacer" v-if="canWhisper || canRemoveFromRoom"></li>
            <li @click="addRoleIcon">
              <font-awesome-icon icon="theater-masks" />Select role
            </li>
            <li
              v-for="side in alignmentChoices"
              :key="side"
              @click="setAlignment(side)"
            >
              <font-awesome-icon icon="yin-yang" />Make {{ side === "good" ? "Good" : "Evil" }}
            </li>
            <li @click="sendRole" v-if="canSendRole">
              <font-awesome-icon icon="theater-masks" />Send Role
            </li>
            <li @click="sendBluffs(bluffs)" v-if="canSendBluffs">
              <font-awesome-icon icon="theater-masks" />Send Demon Bluffs
            </li>
            <li @click="sendBluffs(lunaticBluffs)" v-if="canSendLunaticBluffs">
              <font-awesome-icon icon="theater-masks" />Send Lunatic Bluffs
            </li>
            <li @click="sendGrimoire" v-if="canSendGrimoire">
              <font-awesome-icon icon="book-open" />Send Grimoire
            </li>
            <li @click="lowerHand" v-if="handUp">
              <font-awesome-icon icon="hand-paper" />Lower hand
            </li>
            <li @click="restoreGhostVote" v-if="player.isDead && player.isVoteless">
              <font-awesome-icon icon="vote-yea" />Restore ghost vote
            </li>
            <li @click="removeMark" v-if="session.markedPlayer === index">
              <font-awesome-icon icon="skull" />Remove mark
            </li>
            <li @click="reveal(player.role.id)" v-if="canReveal">
              <font-awesome-icon icon="eye" />Reveal Role
            </li>
            <li @click="reveal('drunk')" v-if="canRevealTwist">
              <font-awesome-icon icon="wine-bottle" />Reveal as Drunk
            </li>
            <li @click="reveal('lunatic')" v-if="canRevealTwist">
              <font-awesome-icon icon="theater-masks" />Reveal as Lunatic
            </li>
            <li
              @click="nominatePlayer()"
              v-if="!session.nomination && voice.phase === 'dusk'"
            >
              <font-awesome-icon icon="hand-point-right" />Nomination
            </li>
          </template>
          <template v-else>
            <li @click="addRoleIcon" v-if="!isTraveler && (amSeated || player.id)">
              <font-awesome-icon icon="theater-masks" />Add Possible Role
            </li>
            <li @click="claimSeat" v-if="!player.id">
              <font-awesome-icon icon="chair" />Claim seat
            </li>
            <li @click="requestChat" v-if="canRequestChat">
              <font-awesome-icon icon="comments" />Request chat
            </li>
            <li @click="inviteChat" v-if="canInvite">
              <font-awesome-icon icon="comments" />Invite to Room
              {{ myChat.num }}
            </li>
            <li @click="requestJoin" v-if="canJoin">
              <font-awesome-icon icon="comments" />Request to join Room
              {{ theirChat.num }}
            </li>
          </template>
        </ul>
      </transition>

      <transition name="fold">
        <ul class="menu" v-if="isMenuOpen">
          <li
            @click="changePronouns"
            v-if="
              !session.isSpectator ||
                (session.isSpectator && player.id === session.playerId)
            "
          >
            <font-awesome-icon icon="venus-mars" />Change Pronouns
          </li>
          <!-- players can rename themselves, unless the Storyteller locked it -->
          <li
            @click="changeOwnName"
            v-if="
              session.isSpectator &&
                player.id === session.playerId &&
                !player.nameLocked
            "
          >
            <font-awesome-icon icon="user-edit" />Change Name
          </li>
          <template v-if="!session.isSpectator">
            <li @click="changeName">
              <font-awesome-icon icon="user-edit" />Rename
            </li>
            <li @click="updatePlayer('nameLocked', !player.nameLocked, true)">
              <font-awesome-icon :icon="player.nameLocked ? 'lock-open' : 'lock'" />
              {{ player.nameLocked ? "Unlock name" : "Lock name" }}
            </li>
            <li @click="movePlayer()" :class="{ disabled: session.lockedVote }">
              <font-awesome-icon icon="redo-alt" />
              Move player
            </li>
            <li @click="swapPlayer()" :class="{ disabled: session.lockedVote }">
              <font-awesome-icon icon="exchange-alt" />
              Swap seats
            </li>
            <li @click="removePlayer" :class="{ disabled: session.lockedVote }">
              <font-awesome-icon icon="times-circle" />
              Remove
            </li>
            <li
              @click="updatePlayer('id', '', true)"
              v-if="player.id && session.sessionId"
            >
              <font-awesome-icon icon="chair" />
              Empty seat
            </li>
            <li @click="toggleMutePlayer" v-if="player.id && voice.joined">
              <font-awesome-icon
                :icon="playerMuted ? 'microphone' : 'microphone-slash'"
              />{{
                voice.allMuted
                  ? playerMuted
                    ? "ST Unmute"
                    : "ST Mute"
                  : playerMuted
                  ? "Unmute player"
                  : "Mute player"
              }}
            </li>
          </template>
          <li
            class="volume"
            v-if="player.id && player.id !== session.playerId && voice.joined"
          >
            <font-awesome-icon icon="volume-up" />
            <input
              type="range"
              min="0"
              max="200"
              step="5"
              :value="volume"
              @input="setVolume"
              title="How loud this player is for you"
            />
            <span>{{ volume }}%</span>
          </li>
          <li
            @click="claimSeat"
            v-if="session.isSpectator"
            :class="{ disabled: player.id && player.id !== session.playerId }"
          >
            <font-awesome-icon icon="chair" />
            <template v-if="!player.id">
              Claim seat
            </template>
            <template v-else-if="player.id === session.playerId">
              Vacate seat
            </template>
            <template v-else> Seat occupied</template>
          </li>
        </ul>
      </transition>
    </div>

    <template v-if="player.reminders">
      <div
        class="reminder"
        :key="reminder.role + ' ' + reminder.name"
        v-for="reminder in player.reminders"
        :class="[reminder.role]"
        @click="removeReminder(reminder)"
      >
        <span
          class="icon"
          :class="{ art: !(reminder.image && grimoire.isImageOptIn) }"
          :style="{
            backgroundImage: `url(${
              reminder.image && grimoire.isImageOptIn
                ? reminder.image
                : roleIcon({ id: reminder.role, imageAlt: reminder.imageAlt })
            })`
          }"
        ></span>
        <span class="text">{{ reminder.name }}</span>
      </div>
    </template>
    <div class="reminder add" @click="$emit('trigger', ['openReminderModal'])">
      <span class="icon"></span>
    </div>
    <div class="reminderHoverTarget"></div>
  </li>
</template>

<script>
import Token from "./Token";
import { mapGetters, mapState } from "vuex";
import { roleIcon, defaultAlignment } from "../icons";
import voice from "../voice";

// characters that get to see the Grimoire (add more here)
const GRIMOIRE_ROLES = ["spy", "widow"];

// End of Game: revealing as one of these turns the card over a second time
const TWISTS = ["drunk", "lunatic"];

export default {
  components: {
    Token
  },
  props: {
    player: {
      type: Object,
      required: true
    }
  },
  computed: {
    ...mapState("players", ["players", "bluffs", "lunaticBluffs"]),
    ...mapState(["grimoire", "session"]),
    ...mapGetters({ nightOrder: "players/nightOrder" }),
    // Storyteller: a seated player with a character on their token
    canSendRole() {
      return (
        !this.session.isSpectator &&
        !!this.session.sessionId &&
        !!this.player.id &&
        !!(this.player.role && this.player.role.id)
      );
    },
    // Storyteller: the sides this seat's character can be switched to
    alignmentChoices() {
      if (this.session.isSpectator) return [];
      const role = this.player.role || {};
      if (!role.id || role.team === "fabled") return [];
      const current = this.player.alignment || defaultAlignment(role);
      return ["good", "evil"].filter(side => side !== current);
    },
    // this seat's Character Quiz streak (your own comes straight from you)
    streak() {
      const id = this.player.id;
      if (!id) return 0;
      if (id === this.session.playerId) return this.session.quizStreak || 0;
      return this.session.streaks[id] || 0;
    },
    index: function() {
      return this.players.indexOf(this.player);
    },
    speaking: function() {
      return (
        !!this.player.id && this.voice.speakingIds.includes(this.player.id)
      );
    },
    isYou: function() {
      return (
        !!this.session.sessionId &&
        !!this.player.id &&
        this.player.id === this.session.playerId
      );
    },
    // the Storyteller can pull a seated player into a private chat, in any phase
    // the Storyteller is in their own private room (or a private chat)
    myPrivateRoom: function() {
      return !this.session.isSpectator && !!this.myChat && this.myChat.whisper
        ? this.myChat
        : null;
    },
    canRemoveFromRoom: function() {
      return (
        !!this.myPrivateRoom &&
        !!this.player.id &&
        !!this.theirChat &&
        this.theirChat.id === this.myPrivateRoom.id
      );
    },
    // someone has taken this seat but has no character yet: Storytellers see it
    // on every seat, a player sees it on their own
    needsRole: function() {
      return (
        (!this.session.isSpectator || this.isYou) &&
        !!this.player.id &&
        !(this.player.role && this.player.role.id)
      );
    },
    canWhisper: function() {
      return (
        !this.session.isSpectator &&
        this.voice.joined &&
        !!this.player.id &&
        !(this.myChat && this.theirChat && this.myChat.id === this.theirChat.id)
      );
    },
    // the Storyteller can show the Spy or the Widow the Grimoire as it is right now
    canSendGrimoire: function() {
      return (
        !this.session.isSpectator &&
        this.voice.joined &&
        !!this.player.id &&
        !!this.player.role &&
        GRIMOIRE_ROLES.includes(this.player.role.id)
      );
    },
    // the Storyteller can hand the demon the bluffs they have set
    canSendBluffs: function() {
      return (
        !this.session.isSpectator &&
        this.voice.joined &&
        !!this.player.id &&
        !!this.player.role &&
        this.player.role.team === "demon" &&
        !this.isLunatic &&
        this.bluffs.some(r => r && r.id)
      );
    },
    // this player has the "Lunatic" reminder (they think they're the Demon)
    isLunatic: function() {
      return (this.player.reminders || []).some(
        r => r.role === "lunatic" && r.name === "Lunatic"
      );
    },
    // the Lunatic gets their own bluffs, which arrive as their "demon bluffs"
    canSendLunaticBluffs: function() {
      return (
        !this.session.isSpectator &&
        this.voice.joined &&
        !!this.player.id &&
        this.isLunatic &&
        this.lunaticBluffs.some(r => r && r.id)
      );
    },
    playerMuted: function() {
      // one by one, or by Mute all (unless a Storyteller let them talk through it)
      return (
        !!this.player.id &&
        (this.voice.mutedPlayers.includes(this.player.id) ||
          (this.voice.allMuted &&
            !this.voice.exemptPlayers.includes(this.player.id)))
      );
    },
    isTraveler: function() {
      return !!this.player.role && this.player.role.team === "traveler";
    },
    // private chats, only while the Storyteller's chat timer is running
    myChat: function() {
      return voice.chatOf(this.session.playerId);
    },
    theirChat: function() {
      return voice.chatOf(this.player.id);
    },
    // End of Game: the reveal card is there (face down) all through the phase
    showReveal: function() {
      return this.voice.phase === "end" || !!this.player.revealed;
    },
    // revealed as the Drunk or the Lunatic: the card turns over once more
    isTwist: function() {
      return TWISTS.includes(this.player.revealed);
    },
    // the role side: the revealed role, or (after "Reveal as Drunk/Lunatic") the one shown before
    roleFaceRole: function() {
      const id = this.player.revealed;
      if (id && !this.isTwist) return this.roleById(id);
      return this.revealFrom;
    },
    // the good / evil version the reveal shows (the player's side when revealed)
    revealSide: function() {
      return this.player.revealed ? this.player.revealedAlignment || "" : "";
    },
    // the second turn's side: the Drunk or the Lunatic
    twistRole: function() {
      return this.roleById(this.isTwist ? this.player.revealed : "drunk");
    },
    canReveal: function() {
      return (
        this.voice.phase === "end" &&
        !!this.player.role &&
        !!this.player.role.id &&
        !this.player.revealed
      );
    },
    // after revealing, the Storyteller can show they were really the Drunk or the Lunatic
    canRevealTwist: function() {
      return (
        this.voice.phase === "end" && !!this.player.revealed && !this.isTwist
      );
    },
    // while you're in a private chat, everyone not in it is darkened
    outOfRoom: function() {
      if (!this.myChat) {
        // you're in town: seats off in one of the numbered rooms everyone can see
        // are darkened (Storyteller Rooms and invisible Storytellers stay hidden)
        const chat = this.theirChat;
        return (
          !!chat &&
          (!chat.whisper || !!chat.seen) &&
          !(chat.hidden || []).includes(this.player.id)
        );
      }
      return !(this.theirChat && this.theirChat.id === this.myChat.id);
    },
    chatTarget: function() {
      return (
        this.session.isSpectator &&
        this.amSeated && // spectators can't start or join private chats
        this.voice.joined &&
        this.voice.timerActive &&
        !!this.player.id &&
        !this.isYou
      );
    },
    // asking someone already in a chat puts you on hold until they answer
    canRequestChat: function() {
      // nobody can ask their way into a chat with the Storyteller
      const theirs = this.theirChat;
      return this.chatTarget && !this.myChat && !(theirs && theirs.whisper);
    },
    canInvite: function() {
      return (
        this.chatTarget &&
        !!this.myChat &&
        !this.myChat.whisper &&
        !this.theirChat
      );
    },
    canJoin: function() {
      // Storyteller Rooms can't be asked into, only the numbered rooms
      return (
        this.chatTarget &&
        !this.myChat &&
        !!this.theirChat &&
        !this.theirChat.whisper
      );
    },
    // a seat's portrait that opens a menu brightens on hover, like the
    // Storyteller's portrait does: every seat for Storytellers, other seats
    // with something to offer for players
    // you're in town and this player is in a room everyone can see: say which
    inRoomLabel: function() {
      if (this.myChat || !this.outOfRoom) return "";
      const chat = this.theirChat;
      return chat.whisper ? "In Storyteller Room" : `In Room ${chat.num}`;
    },
    // a spectator on an empty seat: clicking the portrait claims it straight away
    quickClaim: function() {
      return this.session.isSpectator && !this.amSeated && !this.player.id;
    },
    tokenClickable: function() {
      if (!this.session.isSpectator) return true;
      return !this.isYou && this.hasTokenMenu;
    },
    // clicking your own portrait raises your hand
    canRaiseHand: function() {
      return this.isYou && this.session.isSpectator && this.voice.joined;
    },
    // you have a seat: spectators can talk in town, claim an empty seat, or
    // note a possible role on a taken one (no private chats)
    amSeated: function() {
      const me = this.session.playerId;
      return !!me && this.$store.state.players.players.some(p => p.id === me);
    },
    hasTokenMenu: function() {
      return (
        (!this.isTraveler && (this.amSeated || !!this.player.id)) ||
        !this.player.id ||
        this.canRequestChat ||
        this.canInvite ||
        this.canJoin
      );
    },
    handUp: function() {
      return !!this.player.id && this.voice.handIds.includes(this.player.id);
    },
    isMuted: function() {
      return !!this.player.id && this.voice.mutedIds.includes(this.player.id);
    },
    // your own seat always shows the toggle; other seats only show it while muted
    showMic: function() {
      return (
        !!this.session.sessionId &&
        this.voice.joined &&
        !!this.player.id &&
        (this.isYou || this.isMuted)
      );
    },
    // the Storyteller has everyone muted, so players can't unmute themselves
    // (unless a Storyteller let this one talk through Mute all)
    micLocked: function() {
      return this.voice.tsLocked;
    },
    micTitle: function() {
      if (!this.isYou) {
        return this.playerMuted ? "Muted by the Storyteller" : "Muted";
      }
      if (this.micLocked && this.isMuted) return "Muted by the Storyteller";
      return this.isMuted
        ? "Unmute yourself in the Town Square"
        : "Mute yourself in the Town Square";
    },
    volume: function() {
      const v = this.voice.volumes[this.player.id];
      return v === undefined ? 100 : v;
    },
    usingGhostVote: function() {
      const nomination = this.session.nomination;
      if (!nomination || !this.player.isDead || !this.session.votes[this.index]) {
        return false;
      }
      // voting for a Traveller doesn't use the ghost vote
      const nominee = this.players[nomination[1]];
      return !(nominee && nominee.role && nominee.role.team === "traveler");
    },
    voteLocked: function() {
      const session = this.session;
      const players = this.players.length;
      if (!session.nomination) return false;
      const indexAdjusted =
        (this.index - 1 + players - session.nomination[1]) % players;
      return indexAdjusted < session.lockedVote - 1;
    },
    zoom: function() {
      const unit = window.innerWidth > window.innerHeight ? "vh" : "vw";
      // a little smaller in a live session, to make room for the phase bar
      const shrink = this.session.sessionId ? 1.5 : 0;
      let base = 12;
      if (this.players.length < 7) base = 18;
      else if (this.players.length <= 10) base = 16;
      else if (this.players.length <= 15) base = 14;
      return { width: base - shrink + this.grimoire.zoom + unit };
    }
  },
  data() {
    return {
      isMenuOpen: false,
      isTokenMenuOpen: false,
      isDeathMenuOpen: false,
      isSwap: false,
      voice: voice.state,
      revealFrom: null // the role shown before this reveal, so "Reveal as Drunk" flips from it
    };
  },
  watch: {
    "player.revealed"(value, old) {
      this.revealFrom = value ? this.roleById(old) : null;
    }
  },
  // a click anywhere outside this seat closes its open menus
  mounted() {
    document.addEventListener("pointerdown", this.closeIfOutside, true);
  },
  beforeDestroy() {
    document.removeEventListener("pointerdown", this.closeIfOutside, true);
  },
  methods: {
    roleIcon,
    closeIfOutside(event) {
      if (!this.isMenuOpen && !this.isTokenMenuOpen && !this.isDeathMenuOpen) return;
      if (this.$el.contains(event.target)) return;
      this.isMenuOpen = false;
      this.isTokenMenuOpen = false;
      this.isDeathMenuOpen = false;
    },
    changePronouns() {
      if (this.session.isSpectator && this.player.id !== this.session.playerId)
        return;
      const pronouns = prompt("Player pronouns", this.player.pronouns);
      //Only update pronouns if not null (prompt was not cancelled)
      if (pronouns !== null) {
        this.updatePlayer("pronouns", pronouns, true);
      }
    },
    // asks the Storyteller before marking someone dead
    confirmRevive() {
      const name = this.player.name || "this player";
      return confirm(`Bring ${name} back to life?`);
    },
    // Storyteller: marking someone dead asks how (Execute or Kill reveal)
    kill(sound) {
      this.isDeathMenuOpen = false;
      if (this.session.isSpectator || this.player.isDead) return;
      // set before the death itself, so everyone hears the right sound
      this.updatePlayer("deathSound", sound);
      this.toggleStatus(true);
    },
    toggleStatus(chosen = false) {
      if (this.session.isSpectator) return;
      if (!this.player.isDead && !chosen) {
        this.isMenuOpen = false;
        this.isTokenMenuOpen = false;
        this.isDeathMenuOpen = !this.isDeathMenuOpen;
        return;
      }
      // in the public view a dead player first loses their vote, the next click revives them
      const revives =
        this.player.isDead &&
        (!this.grimoire.isPublic || this.player.isVoteless);
      if (revives && !this.confirmRevive()) return;
      // a death clears their mark for execution
      if (!this.player.isDead && this.session.markedPlayer === this.index) {
        this.$store.commit("session/setMarkedPlayer", -1);
      }
      if (this.grimoire.isPublic) {
        if (!this.player.isDead) {
          this.updatePlayer("isDead", true);
          if (this.player.isMarked) {
            this.updatePlayer("isMarked", false);
          }
        } else if (this.player.isVoteless) {
          this.updatePlayer("isVoteless", false);
          this.updatePlayer("isDead", false);
        } else {
          this.updatePlayer("isVoteless", true);
        }
      } else {
        this.updatePlayer("isDead", !this.player.isDead);
        if (this.player.isMarked) {
          this.updatePlayer("isMarked", false);
        }
        if (this.player.isVoteless) {
          this.updatePlayer("isVoteless", false);
        }
      }
    },
    changeName() {
      if (this.session.isSpectator) return;
      const name = prompt("Player name", this.player.name) || this.player.name;
      this.updatePlayer("name", name, true);
    },
    changeOwnName() {
      this.isMenuOpen = false;
      if (this.player.nameLocked) return;
      const name = prompt("Your name", this.player.name);
      if (name === null || !name.trim()) return;
      // the Storyteller applies it to your seat; your voice name follows
      this.$store.commit("session/renameSelf", name.trim().slice(0, 30));
      voice.setMyName(name);
    },
    removeReminder(reminder) {
      const reminders = [...this.player.reminders];
      reminders.splice(this.player.reminders.indexOf(reminder), 1);
      this.updatePlayer("reminders", reminders, true);
    },
    // Storyteller: send this token (character and good/evil version) to its player
    sendRole() {
      this.isTokenMenuOpen = false;
      this.$store.commit("session/sendRole", this.index);
    },
    // back to the character's own side is stored as "" (the default)
    setAlignment(side) {
      this.isTokenMenuOpen = false;
      const value = side === defaultAlignment(this.player.role) ? "" : side;
      this.updatePlayer("alignment", value);
    },
    updatePlayer(property, value, closeMenu = false) {
      if (
        this.session.isSpectator &&
        property !== "reminders" &&
        property !== "pronouns"
      )
        return;
      this.$store.commit("players/update", {
        player: this.player,
        property,
        value
      });
      if (closeMenu) {
        this.isMenuOpen = false;
      }
    },
    removePlayer() {
      this.isMenuOpen = false;
      this.$emit("trigger", ["removePlayer"]);
    },
    swapPlayer(player) {
      this.isMenuOpen = false;
      this.$emit("trigger", ["swapPlayer", player]);
    },
    movePlayer(player) {
      this.isMenuOpen = false;
      this.$emit("trigger", ["movePlayer", player]);
    },
    nominatePlayer(player) {
      this.isMenuOpen = false;
      this.isTokenMenuOpen = false;
      // no player passed = this seat is starting a nomination; dead players can't nominate
      if (
        !player &&
        this.player.isDead &&
        !confirm("This player is dead and cannot nominate, continue?")
      ) {
        return;
      }
      this.$emit("trigger", ["nominatePlayer", player]);
    },
    cancel() {
      this.$emit("trigger", ["cancel"]);
    },
    toggleMutePlayer() {
      this.isMenuOpen = false;
      voice.stToggleMute(this.player.id);
    },
    // Storyteller: give a dead player their ghost vote back
    restoreGhostVote() {
      this.isTokenMenuOpen = false;
      if (this.session.isSpectator || !this.player.isDead) return;
      this.updatePlayer("isVoteless", false);
    },
    claimSeat() {
      this.isMenuOpen = false;
      this.isTokenMenuOpen = false;
      this.$emit("trigger", ["claimSeat"]);
    },
    // the seat toggle is your Town Square mute; private chats have their own
    toggleMic() {
      voice.toggleTsMic();
    },
    // Players: your own circle raises / lowers your hand, someone else's opens a menu.
    // The Storyteller keeps the old behaviour and opens the role picker.
    onTokenClick() {
      this.isDeathMenuOpen = false;
      if (!this.session.isSpectator) {
        this.isMenuOpen = false;
        this.isTokenMenuOpen = !this.isTokenMenuOpen;
      } else if (this.quickClaim) {
        this.isMenuOpen = false;
        this.isTokenMenuOpen = false;
        this.claimSeat();
      } else if (this.isYou) {
        this.isTokenMenuOpen = false;
        voice.toggleHand();
      } else if (!this.hasTokenMenu) {
        return;
      } else {
        this.isMenuOpen = false;
        this.isTokenMenuOpen = !this.isTokenMenuOpen;
      }
    },
    lowerHand() {
      this.isTokenMenuOpen = false;
      voice.lowerHand(this.player.id);
    },
    sendBluffs(list) {
      this.isTokenMenuOpen = false;
      const roles = [0, 1, 2].map(i => {
        const role = list[i];
        if (!role || !role.id) return null;
        return role.isCustom ? role : { id: role.id };
      });
      voice.sendBluffs(this.player.id, roles);
    },
    sendGrimoire() {
      this.isTokenMenuOpen = false;
      const seats = this.players.map(p => ({
        role:
          p.role && p.role.id ? (p.role.isCustom ? p.role : { id: p.role.id }) : null,
        alignment: (p.role && p.role.id && p.alignment) || "",
        reminders: (p.reminders || []).map(r => ({
          role: r.role,
          name: r.name,
          image: r.image,
          imageAlt: r.imageAlt
        }))
      }));
      voice.sendGrimoire(this.player.id, seats);
    },
    reveal(roleId) {
      this.isTokenMenuOpen = false;
      // the side goes first, so the card turns over already showing it
      const side = (this.player.role && this.player.role.id && this.player.alignment) || "";
      if ((this.player.revealedAlignment || "") !== side) {
        this.updatePlayer("revealedAlignment", side);
      }
      this.updatePlayer("revealed", roleId);
    },
    roleById(id) {
      if (!id) return null;
      return (
        this.$store.state.roles.get(id) ||
        this.$store.getters.rolesJSONbyId.get(id) ||
        null
      );
    },
    startWhisper() {
      this.isTokenMenuOpen = false;
      voice.whisper(this.player.id);
    },
    // a Storyteller Room with this player that everyone can see
    startPublicChat() {
      this.isTokenMenuOpen = false;
      voice.whisper(this.player.id, true);
    },
    removeFromRoom() {
      this.isTokenMenuOpen = false;
      voice.kick(this.player.id);
    },
    requestChat() {
      this.isTokenMenuOpen = false;
      voice.requestChat(this.player.id);
    },
    inviteChat() {
      this.isTokenMenuOpen = false;
      voice.invite(this.player.id);
    },
    requestJoin() {
      this.isTokenMenuOpen = false;
      if (this.theirChat) voice.requestJoin(this.theirChat.id);
    },
    removeMark() {
      this.isTokenMenuOpen = false;
      this.$store.commit("session/setMarkedPlayer", -1);
    },
    addRoleIcon() {
      this.isTokenMenuOpen = false;
      this.$emit("trigger", ["openRoleModal"]);
    },
    setVolume(event) {
      voice.setVolume(this.player.id, parseInt(event.target.value, 10));
    },
    /**
     * Allow the ST to override a locked vote.
     */
    vote() {
      if (this.session.isSpectator) return;
      if (!this.voteLocked) return;
      this.$store.commit("session/voteSync", [
        this.index,
        !this.session.votes[this.index]
      ]);
    }
  }
};
</script>

<style lang="scss">
@import "../vars.scss";

.fold-enter-active,
.fold-leave-active {
  transition: transform 250ms ease-in-out;
  transform-origin: left center;
  transform: perspective(200px);
}
.fold-enter,
.fold-leave-to {
  transform: perspective(200px) rotateY(90deg);
}

/***** Player token *****/
.circle .player {
  margin-bottom: 10px;

  &:before {
    content: " ";
    display: block;
    padding-top: 100%;
  }

  .shroud {
    top: 0;
    left: 35%;
    position: absolute;
    width: 30%;
    height: 25%;
    cursor: pointer;
    transform: rotateX(0deg);
    transform-origin: top center;
    transition: transform 200ms ease-in-out;
    z-index: 2;
    filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.8));

    &:before {
      content: " ";
      background: url("../assets/shroud.png") center -10px no-repeat;
      background-size: auto 110%;
      position: absolute;
      margin-left: -50%;
      width: 100%;
      height: 100%;
      left: 50%;
      top: -30%;
      opacity: 0;
      transform: perspective(400px) scale(1.5);
      transform-origin: top center;
      transition: all 200ms;
      pointer-events: none;
    }

    #townsquare.spectator & {
      pointer-events: none;
    }

    #townsquare:not(.spectator) &:hover:before {
      opacity: 0.5;
      top: -10px;
      transform: scale(1);
    }
  }

  // dead: the marker is drawn full size (as wide as the token, 45% of it tall)
  // while the clickable area stays the small box at the top
  &.dead .shroud:before {
    opacity: 1;
    top: 0;
    width: 333.33%;
    height: 180%;
    margin-left: -166.67%;
    transform: perspective(400px) scale(1);
  }

  #townsquare:not(.spectator) &.dead .shroud:hover:before {
    opacity: 1;
  }

  // End of Game: once the role is revealed, the dead marker fades so the role shows
  #townsquare &.dead.revealed .shroud:before,
  #townsquare:not(.spectator) &.dead.revealed .shroud:hover:before {
    opacity: 0.4;
  }
}

/****** End of Game reveal ******/
// Like hiding the grimoire: the seat's portrait turns away as the revealed role turns
// in (both sides of one card), then the role turns away as the Drunk turns in.
.player .token.reveal-face {
  z-index: 1;
  pointer-events: none;
  background-image: url("../assets/life.png");
  transform: perspective(400px) rotateY(180deg) !important;
  transition: transform 600ms ease-in-out;
}
.player.revealed .token.reveal-face.role,
.player.revealed-twist .token.reveal-face.twist {
  transform: perspective(400px) rotateY(0deg) !important;
  // the side facing up takes the clicks (the portrait is turned away)
  pointer-events: auto;
}
.player.revealed-twist .token.reveal-face.role {
  transform: perspective(400px) rotateY(-180deg) !important;
  pointer-events: none;
}
#townsquare .circle .player.revealed > .token:not(.reveal-face),
#townsquare.public .circle .player.revealed > .life {
  transform: perspective(400px) rotateY(-180deg) !important;
  transition-duration: 600ms;
}

/****** Life token *******/
.player {
  z-index: 2;
  .life {
    border-radius: 50%;
    width: 100%;
    background: url("../assets/life.png") center center;
    background-size: 100%;
    border: 3px solid black;
    box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
    cursor: pointer;
    transition: transform 200ms ease-in-out;
    transform: perspective(400px) rotateY(180deg);
    backface-visibility: hidden;
    position: absolute;
    left: 0;
    top: 0;

    &:before {
      content: " ";
      display: block;
      padding-top: 100%;
    }
  }

  &.dead {
    &.no-vote .life:after {
      display: none;
    }

    .life {
      background-image: url("../assets/death.png");

      &:after {
        content: " ";
        position: absolute;
        left: 0;
        top: 0;
        width: 100%;
        background: url("../assets/vote.png") center center no-repeat;
        background-size: 50%;
        height: 100%;
        pointer-events: none;
      }
    }
  }

  &.traveler .life {
    filter: grayscale(100%);
  }

  // not in your private chat
  &.out-of-room {
    .life,
    .token {
      filter: brightness(0.35);
    }
    &.traveler .life {
      filter: grayscale(100%) brightness(0.35);
    }
  }
}

#townsquare.public .player {
  .shroud {
    transform: perspective(400px) rotateX(90deg);
    pointer-events: none;
  }

  .life {
    transform: perspective(400px) rotateY(0deg);
  }

  &.traveler:not(.dead) .token {
    transform: perspective(400px) scale(0.8);
    pointer-events: none;
    transition-delay: 0s;
  }

  &.traveler.dead .token {
    transition-delay: 0s;
  }
}

/***** Role token ******/
.player .token {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  transition: transform 200ms ease-in-out;
  transform: perspective(400px) rotateY(0deg);
  backface-visibility: hidden;
}

#townsquare.public .circle .token {
  transform: perspective(400px) rotateY(-180deg);
}

/****** Player choice icons *******/
.player .overlay {
  width: 100%;
  position: absolute;
  pointer-events: none;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  &:after {
    content: " ";
    display: block;
    padding-top: 100%;
  }
}
.player .overlay svg {
  position: absolute;
  filter: drop-shadow(0 0 3px black);
  z-index: 2;
  cursor: pointer;
  &.swap,
  &.move,
  &.nominate,
  &.vote,
  &.cancel {
    width: 50%;
    height: 60%;
    opacity: 0;
    pointer-events: none;
    transition: all 250ms;
    transform: scale(0.2);
    * {
      stroke-width: 10px;
      stroke: white;
      fill: url(#default);
    }
    &:hover *,
    &.fa-hand-paper * {
      fill: url(#demon);
    }
    &.fa-times * {
      fill: url(#townsfolk);
    }
  }
}

// other player voted yes, but is not locked yet
#townsquare.vote .player.vote-yes .overlay svg.vote.fa-hand-paper {
  opacity: 0.5;
  transform: scale(1);
}

// you voted yes | a locked vote yes | a locked vote no
#townsquare.vote .player.you.vote-yes .overlay svg.vote.fa-hand-paper,
#townsquare.vote .player.vote-lock.vote-yes .overlay svg.vote.fa-hand-paper,
#townsquare.vote .player.vote-lock:not(.vote-yes) .overlay svg.vote.fa-times {
  opacity: 1;
  transform: scale(1);
}

// a dead player using their ghost vote: their raised hand is light blue
.player.ghost-vote .overlay svg.vote.fa-hand-paper * {
  fill: url(#ghost);
}

// a locked vote can be clicked on by the ST
#townsquare.vote:not(.spectator) .player.vote-lock .overlay svg.vote {
  pointer-events: all;
}

li.from:not(.nominate) .player .overlay svg.cancel {
  opacity: 1;
  transform: scale(1);
  pointer-events: all;
}

li.swap:not(.from) .player .overlay svg.swap,
li.nominate .player .overlay svg.nominate,
li.move:not(.from) .player .overlay svg.move {
  opacity: 1;
  transform: scale(1);
  pointer-events: all;
}

/****** Vote icon ********/
.player .has-vote {
  color: #fff;
  filter: drop-shadow(0 0 3px black);
  transition: opacity 250ms;
  z-index: 2;

  #townsquare.public & {
    opacity: 0;
    pointer-events: none;
  }
}

.has-vote {
  position: absolute;
  margin-top: -15%;
  right: 2px;
}

/****** Session seat glow *****/
@mixin glow($name, $color) {
  @keyframes #{$name}-glow {
    0% {
      box-shadow: 0 0 rgba($color, 1);
      border-color: $color;
    }
    50% {
      border-color: black;
    }
    100% {
      box-shadow: 0 0 20px 16px transparent;
      border-color: $color;
    }
  }

  .player.you.#{$name} .token {
    animation: #{$name}-glow 5s ease-in-out infinite;
  }

  // "Disable Animations": a steady glow in the same colour instead of the pulse
  #app.static .player.you.#{$name} .token {
    border-color: $color;
    box-shadow: 0 0 10px 4px rgba($color, 0.8);
  }
}

@include glow("townsfolk", $townsfolk);
@include glow("outsider", $outsider);
@include glow("demon", $demon);
@include glow("minion", $minion);
@include glow("traveler", $traveler);

.player.you .token {
  animation: townsfolk-glow 5s ease-in-out infinite;
}

// no character yet: the steady glow is townsfolk blue, like the pulse
#app.static .player.you:not(.townsfolk):not(.outsider):not(.demon):not(.minion):not(.traveler)
  .token {
  border-color: $townsfolk;
  box-shadow: 0 0 10px 4px rgba($townsfolk, 0.8);
}

/****** Marked icon ******/
.player .marked {
  position: absolute;
  width: 100%;
  top: 0;
  filter: drop-shadow(0px 0px 6px black);
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 250ms;
  opacity: 0;
  &:before {
    content: " ";
    padding-top: 100%;
    display: block;
  }
  svg {
    height: 60%;
    width: 60%;
    position: absolute;
    stroke: white;
    stroke-width: 15px;
    path {
      fill: white;
    }
  }
}
.player.marked .marked {
  opacity: 0.5;
}

/****** Seat icon ********/
.player .seat {
  position: absolute;
  left: 2px;
  margin-top: -15%;
  color: #fff;
  filter: drop-shadow(0 0 3px black);
  cursor: default;
  z-index: 2;
  &.highlight {
    animation-iteration-count: 1;
    animation: redToWhite 1s normal forwards;
  }
}

// highlight animation
@keyframes redToWhite {
  from {
    color: $demon;
  }
  to {
    color: white;
  }
}

.player.you .seat {
  color: $townsfolk;
}

/***** A seat's portrait lightens on hover when clicking it opens a menu *****/
.player.token-clickable:not(.out-of-room) > .token {
  cursor: pointer;
  &:hover {
    filter: brightness(1.2);
  }
}

/***** "In Room 2" on a darkened portrait, low enough to clear the dead shroud *****/
.player > .room-label {
  position: absolute;
  top: 45%;
  left: 50%;
  transform: translateX(-50%);
  width: 110%;
  text-align: center;
  font-size: 85%;
  font-weight: bold;
  line-height: 1.1;
  color: white;
  text-shadow: 0 0 4px black, 0 0 4px black, 0 0 2px black;
  pointer-events: none;
  z-index: 3; // over the darkened token (the shroud only covers the top)
}

/***** "Claim Seat" over an empty seat's portrait (spectators) *****/
.player > .claim-label {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  aspect-ratio: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-weight: bold;
  color: white;
  text-shadow: 0 0 4px black, 0 0 4px black, 0 0 2px black;
  pointer-events: none; // the portrait underneath takes the click
  z-index: 3;
  opacity: 0;
  transition: opacity 200ms ease-in-out;
}
.player > .token:hover ~ .claim-label {
  opacity: 1;
}

/***** Player name *****/
.player > .name {
  right: 10%;
  display: flex;
  justify-content: center;
  font-size: 120%;
  line-height: 120%;
  cursor: pointer;
  white-space: nowrap;
  width: 120%;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 10px;
  top: 5px;
  box-shadow: 0 0 5px black;
  padding: 0 4px;

  svg {
    top: 3px;
    margin-right: 2px;
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    flex-grow: 1;
  }

  // the name goes red on hover for everyone (players get a menu here too)
  &:hover,
  &.active {
    color: red;
  }

  &:hover .pronouns {
    opacity: 1;
    color: white;
  }

  .pronouns {
    display: flex;
    position: absolute;
    right: 110%;
    max-width: 250px;
    z-index: 25;
    background: rgba(0, 0, 0, 0.5);
    border-radius: 10px;
    border: 3px solid black;
    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
    align-items: center;
    pointer-events: none;
    opacity: 0;
    transition: opacity 200ms ease-in-out;
    padding: 0 4px;
    bottom: -3px;

    &:before {
      content: " ";
      border: 10px solid transparent;
      width: 0;
      height: 0;
      border-left-color: black;
      position: absolute;
      margin-left: 2px;
      left: 100%;
    }
  }
}

/***** Your own nameplate takes your role's colour (only you see this) *****/
@mixin own-plate($team, $color) {
  .player.you.#{$team} > .name {
    border-color: $color;
    box-shadow: 0 0 8px 1px $color;
  }
}
@include own-plate("townsfolk", $townsfolk);
@include own-plate("outsider", $outsider);
@include own-plate("demon", $demon);
@include own-plate("minion", $minion);
@include own-plate("traveler", $traveler);

/***** A seated player still waiting for a character: the same blue as the
       glow around your own portrait before you have a character *****/
.player.needs-role > .name {
  border-color: $townsfolk;
  box-shadow: 0 0 8px 2px $townsfolk;
}

.player.dead > .name {
  opacity: 0.5;
}

/***** Character Quiz streak, on the nameplate's corner *****/
.player > .name .streak-badge {
  position: absolute;
  top: -12px;
  right: -10px;
  padding: 0 6px;
  border-radius: 10px;
  background: #d4a017;
  color: black;
  border: 2px solid black;
  font-size: 70%;
  line-height: 140%;
  font-weight: bold;
  box-shadow: 0 0 4px black;
  pointer-events: none;
  z-index: 1;
}

.player > .name span.empty {
  opacity: 0.6;
}

/***** Talking ring *****/
.player .speaking-ring,
.player .muted-ring {
  position: absolute;
  top: -4px;
  left: -4px;
  width: calc(100% + 8px);
  aspect-ratio: 1 / 1;
  box-sizing: border-box;
  border: 4px solid #3ddc84;
  border-radius: 50%;
  box-shadow: 0 0 12px 3px rgba(61, 220, 132, 0.7);
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms;
  z-index: 1;
}
.player.speaking .speaking-ring:not(.muted-ring) {
  opacity: 1;
}
// only on your own seat: you're talking, but you're muted so nobody hears it
// its own ring, so it fades out red (rather than turning green as it goes)
.player .muted-ring {
  border-color: #ff4d4d;
  box-shadow: 0 0 12px 3px rgba(255, 77, 77, 0.7);
}
.player.muted-talking .muted-ring {
  opacity: 1;
}

/***** Raised hand *****/
.player .hand-raised {
  position: absolute;
  // opposite side to the menu (menu opens right by default), overlapping the circle
  top: 0;
  left: -32%;
  width: 48%;
  aspect-ratio: 1 / 1;
  //font-size: 5.6vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #ffee006b;
  //border: 3px solid #fff000;
  border-radius: 50%;
  box-shadow: 0 0 8px #fff000;
  color: #ffd000;
  pointer-events: none;
  z-index: 4;
}
.player .hand-raised svg {
  width: 80%;
  height: 80%;
}

// your own seat: hovering your portrait shows a faint hand, since a click raises it
.player .hand-raised.preview {
  opacity: 0;
  transform: scale(0.6);
  transition: opacity 200ms ease-in-out, transform 200ms ease-in-out;
}
.player.you > .token {
  cursor: pointer;
}
.player.you > .token:hover ~ .hand-raised.preview {
  opacity: 0.6;
  transform: scale(1);
}

// a hand going down shrinks away for everyone: on other seats the hand is removed
// (this transition), on your own it turns back into the hidden preview (above)
.hand-lower-leave-active {
  transition: opacity 200ms ease-in-out, transform 200ms ease-in-out;
}
.hand-lower-leave-to {
  opacity: 0;
  transform: scale(0.6);
}

// a hand going up pops out for everyone (with "Disable Animations" it just appears)
.player .hand-raised:not(.preview) {
  animation: hand-pop 300ms ease-out;
}
@keyframes hand-pop {
  0% {
    opacity: 0;
    transform: scale(0.3);
  }
  70% {
    opacity: 1;
    transform: scale(1.15);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

// only as tall as its options: must beat ".player > .menu { bottom: ... }" below
// (and in media.scss), or the menu stretches from top: 20% down to the nameplate
.player > .menu.token-menu {
  bottom: auto;
  top: 20%;
  height: auto;
  &:before {
    bottom: auto;
    top: 8px;
  }
}

/***** Mute toggle, down by the nameplate on the same side as the menu *****/
.player .mic-toggle {
  // hover text, styled like a character's ability on its token, above the button
  .tip {
    position: absolute;
    bottom: calc(100% + 16px);
    left: 50%;
    transform: translateX(-50%);
    width: 200px;
    padding: 5px 10px;
    z-index: 25;
    font-size: 13px;
    font-weight: normal;
    line-height: 1.3;
    color: white;
    white-space: normal;
    text-align: center;
    background: rgba(0, 0, 0, 0.5);
    border-radius: 10px;
    border: 3px solid black;
    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
    pointer-events: none;
    opacity: 0;
    transition: opacity 200ms ease-in-out;

    &:before {
      content: " ";
      position: absolute;
      top: 100%;
      left: 50%;
      margin-left: -10px;
      margin-top: 2px;
      width: 0;
      height: 0;
      border: 10px solid transparent;
      border-top-color: black;
    }
  }
  &:hover .tip {
    opacity: 1;
  }

  position: absolute;
  bottom: -3px;
  left: 110%;
  margin-left: 6px;
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 50%;
  box-shadow: 0 0 5px black;
  cursor: pointer;
  z-index: 3;
  &:hover {
    color: red;
  }
  &.muted {
    color: #ff6b6b;
  }
  &.locked {
    cursor: not-allowed;
    opacity: 0.7;
    &:hover {
      color: #ff6b6b;
    }
  }
  // other players' icons just show their state
  &.readonly {
    cursor: default;
    pointer-events: none;
  }
}
// leave room for the mute icon when the nameplate menu opens
.player.has-mic > .menu:not(.token-menu):not(.death-menu) {
  margin-left: 52px;
}

/***** Volume slider in the player menu *****/
.player > .menu li.volume {
  display: flex;
  align-items: center;
  cursor: default;
  &:hover {
    color: inherit;
  }
  input {
    width: 150px;
    margin: 0 6px;
    cursor: pointer;
  }
  // fixed width so "100%" doesn't widen the menu (and move the slider) mid-drag
  span {
    display: inline-block;
    min-width: 5ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
}

/***** Death menu: beside the token like the token menu, level with the shroud *****/
.player > .menu.death-menu {
  bottom: auto;
  top: 0;
  height: auto;
  z-index: 30;
  &:before {
    bottom: auto;
    top: 8px;
  }
}

/***** Player menu *****/
.player > .menu {
  position: absolute;
  left: 110%;
  bottom: -5px;
  text-align: left;
  white-space: nowrap;
  background: rgba(0, 0, 0, 0.5);
  padding: 2px 5px;
  border-radius: 10px;
  border: 3px solid #000;
  margin-left: 15px;
  cursor: pointer;
  box-shadow: 0 0 5px rgba(0, 0, 0, 0.5);

  &:before {
    content: " ";
    width: 0;
    height: 0;
    position: absolute;
    border: 10px solid transparent;
    border-right-color: black;
    right: 100%;
    bottom: 5px;
    margin-right: 2px;
  }

  li:hover {
    color: red;
  }

  // a thin line between groups of options
  li.spacer {
    height: 0;
    margin: 4px 0;
    border-top: 1px solid rgba(255, 255, 255, 0.3);
    cursor: default;
    pointer-events: none;
  }

  li.disabled {
    cursor: not-allowed;
    opacity: 0.5;
    &:hover {
      color: white;
    }
  }

  svg {
    margin-right: 2px;
  }
}

/***** Ability text *****/
#townsquare.public .circle .ability {
  display: none;
}
.circle .player .shroud:hover ~ .token .ability,
.circle .player .token:hover .ability {
  opacity: 1;
}

/**** Night reminders ****/
.player .night-order {
  z-index: 3;
}

.player.dead .night-order em {
  color: #ddd;
  background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, gray 100%);
}

/***** Reminder token *****/
.circle .reminder {
  background: url("../assets/reminder.png") center center;
  background-size: 100%;
  width: 50%;
  height: 0;
  padding-bottom: 50%;
  box-sizing: content-box;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 5px 0 0 -25%;
  border-radius: 50%;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  transition: all 200ms;
  cursor: pointer;

  .text {
    line-height: 90%;
    color: black;
    font-size: 50%;
    font-weight: bold;
    text-align: center;
    margin-top: 50%;
    height: 100%;
    width: 100%;
    position: absolute;
    top: 15%;
    text-shadow: 0 1px 1px #f6dfbd, 0 -1px 1px #f6dfbd, 1px 0 1px #f6dfbd,
      -1px 0 1px #f6dfbd;
  }

  // The label box reaches well below the token. Players at the bottom of the
  // circle stack their tokens upwards, so a later token's invisible label sat
  // on top of the earlier token. Let clicks pass through to the token itself.
  .text,
  .icon {
    pointer-events: none;
  }

  .icon,
  &:after {
    content: " ";
    position: absolute;
    top: 0;
    width: 90%;
    height: 90%;
    background-size: 100%;
    background-position: center 0;
    background-repeat: no-repeat;
    background-image: url("../assets/icons/plus.png");
    transition: opacity 200ms;
  }
  // the built-in character art has more room around it
  .icon.art {
    background-size: 80%;
  }

  &:after {
    background-image: url("../assets/icons/x.png");
    opacity: 0;
    top: 5%;
  }

  &.add {
    opacity: 0;
    top: 30px;
    &:after {
      display: none;
    }
    .icon {
      top: 5%;
    }
  }

  &.custom {
    .icon {
      display: none;
    }
    .text {
      font-size: 70%;
      word-break: break-word;
      margin-top: 0;
      display: flex;
      align-items: center;
      align-content: center;
      justify-content: center;
      border-radius: 50%;
      top: 0;
    }
  }

  &:hover:before {
    opacity: 0;
  }
  &:hover:after {
    opacity: 1;
  }
}

.circle .reminderHoverTarget {
  opacity: 0;
  width: calc(50% + 8px);
  padding-top: calc(50% + 38px);
  margin-top: calc(-25% - 33px);
  margin-left: calc(-25% - 1px);
  border-radius: 0 0 999px 999px;
  pointer-events: auto;
  transform: none !important;
  z-index: -1;
}

.circle li:hover .reminder.add {
  opacity: 1;
  top: 0;
}
.circle li:hover .reminder.add:before {
  opacity: 1;
}

#townsquare.public .reminder {
  opacity: 0;
  pointer-events: none;
}
</style>
