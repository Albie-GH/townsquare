<template>
  <Modal class="messages" v-if="modals.messages" @close="close">
    <h3>{{ voice.isHost ? "Messages" : "Messages with the Storyteller" }}</h3>
    <div class="dm-body" :class="{ host: voice.isHost }">
      <!-- Storytellers: one tab per player and spectator -->
      <ul class="dm-tabs" v-if="voice.isHost">
        <li
          v-for="t in tabs"
          :key="t.pid"
          :class="{ active: t.pid === voice.dmTab, away: !t.here }"
          @click="selectTab(t.pid)"
        >
          <span class="dm-tab-name">{{ t.name }}</span>
          <small v-if="t.spectator">spectator</small>
          <b class="dm-badge" v-if="voice.dmUnread[t.pid]">{{
            voice.dmUnread[t.pid]
          }}</b>
        </li>
        <li class="empty" v-if="!tabs.length">No players yet</li>
      </ul>
      <div class="dm-thread">
        <div class="dm-list" ref="list">
          <div class="dm-empty" v-if="!thread.length">
            {{ emptyText }}
          </div>
          <div
            v-for="m in thread"
            :key="m.id"
            class="dm-msg"
            :class="{ mine: isMine(m), st: m.fromSt }"
          >
            <div class="dm-from">
              {{ senderName(m) }} <span>{{ time(m.ts) }}</span>
            </div>
            <div class="dm-text">{{ m.text }}</div>
          </div>
        </div>
        <form class="dm-input" @submit.prevent="send">
          <textarea
            ref="input"
            v-model="draft"
            rows="2"
            maxlength="1000"
            :disabled="!canSend"
            :placeholder="placeholder"
            @keydown.enter.exact.prevent="send"
            @keyup.stop="onKey"
          ></textarea>
          <button
            type="submit"
            class="button townsfolk"
            :disabled="!canSend || !draft.trim()"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import { mapMutations, mapState } from "vuex";
import voice from "../../voice";
import chatNames from "../chatNames";

export default {
  components: { Modal },
  mixins: [chatNames],
  data() {
    return { draft: "" };
  },
  computed: {
    ...mapState(["modals", "session"]),
    ...mapState("players", ["players"]),
    me() {
      return this.session.playerId;
    },
    stIds() {
      return [this.voice.hostPlayerId, this.voice.cohostPlayerId].filter(Boolean);
    },
    // Storytellers: everyone in voice who isn't a Storyteller, plus anyone who has
    // written before and left. Seats in order first, then spectators.
    tabs() {
      if (!this.voice.isHost) return [];
      const seen = new Set();
      const out = [];
      const here = new Set(this.voice.peers.map(p => p.playerId).filter(Boolean));
      const add = (pid, spectator) => {
        if (!pid || seen.has(pid) || this.stIds.includes(pid) || pid === this.me) return;
        seen.add(pid);
        out.push({ pid, name: this.nameOf(pid), spectator, here: here.has(pid) });
      };
      // seated players who are in voice or have a thread
      this.players.forEach(p => {
        if (p.id && (here.has(p.id) || this.voice.dms[p.id])) add(p.id, false);
      });
      const rest = [];
      this.voice.peers.forEach(p => {
        if (p.playerId && !p.isHost) rest.push(p.playerId);
      });
      Object.keys(this.voice.dms).forEach(pid => rest.push(pid));
      rest
        .filter(pid => !seen.has(pid))
        .sort((a, b) => this.nameOf(a).localeCompare(this.nameOf(b)))
        .forEach(pid => add(pid, true));
      return out;
    },
    // whose thread is showing
    pid() {
      return this.voice.isHost ? this.voice.dmTab : this.me;
    },
    thread() {
      return (this.pid && this.voice.dms[this.pid]) || [];
    },
    canSend() {
      return this.voice.joined && !!this.pid;
    },
    placeholder() {
      if (!this.voice.joined) return "Join voice to send messages";
      if (!this.pid) return "Pick someone to message";
      return this.voice.isHost
        ? `Message ${this.nameOf(this.pid)}... (Enter to send)`
        : "Message the Storyteller... (Enter to send)";
    },
    emptyText() {
      if (!this.pid) return "Pick someone on the left.";
      return this.voice.isHost
        ? `No messages with ${this.nameOf(this.pid)} yet.`
        : "No messages yet. Only the Storytellers can read what you send here.";
    }
  },
  watch: {
    "modals.messages"(open) {
      voice.state.dmOpen = open;
      if (!open) return;
      if (this.voice.isHost) this.pickTab();
      this.markRead();
      this.$nextTick(() => {
        this.scrollDown();
        if (this.$refs.input) this.$refs.input.focus();
      });
    },
    thread() {
      this.markRead();
      this.$nextTick(this.scrollDown);
    },
    "voice.dmTab"() {
      this.draft = "";
      this.markRead();
      this.$nextTick(this.scrollDown);
    },
    tabs() {
      if (this.modals.messages && this.voice.isHost) this.pickTab();
    }
  },
  methods: {
    ...mapMutations(["toggleModal"]),
    close() {
      this.toggleModal("messages");
    },
    // keep the current tab; otherwise the first with unread messages, or the first
    pickTab() {
      const tabs = this.tabs;
      if (tabs.some(t => t.pid === this.voice.dmTab)) return;
      const unread = tabs.find(t => this.voice.dmUnread[t.pid]);
      voice.state.dmTab = (unread || tabs[0] || {}).pid || "";
    },
    selectTab(pid) {
      voice.state.dmTab = pid;
      this.$nextTick(() => this.$refs.input && this.$refs.input.focus());
    },
    markRead() {
      if (this.modals.messages && this.pid) voice.markDmRead(this.pid);
    },
    scrollDown() {
      const el = this.$refs.list;
      if (el) el.scrollTop = el.scrollHeight;
    },
    send() {
      if (!this.canSend || !this.draft.trim()) return;
      voice.sendDm(this.draft, this.voice.isHost ? this.pid : "");
      this.draft = "";
    },
    // typing doesn't trigger shortcuts, but Esc still closes the window
    onKey(event) {
      if (event.key === "Escape") this.close();
    },
    isMine(m) {
      return m.from === this.me;
    },
    senderName(m) {
      if (this.isMine(m)) return "You";
      if (m.fromSt) return m.name || "Storyteller";
      return this.nameOf(m.from);
    },
    time(ts) {
      const d = new Date(ts);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
  }
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

h3 {
  margin: 0 40px 8px;
}

.dm-body {
  display: flex;
  gap: 10px;
  width: 50vw;
  height: 55vh;
  max-width: 100%;
  &.host {
    width: 65vw;
  }
}

.maximized .dm-body {
  width: 90vw;
  height: 82vh;
}

.dm-tabs {
  flex: 0 0 190px;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  border-right: 1px solid rgba(255, 255, 255, 0.25);
  li {
    position: relative;
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 6px 30px 6px 8px;
    margin: 0 6px 3px 0;
    border-radius: 5px;
    cursor: pointer;
    text-align: left;
    &:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    &.active {
      background: rgba(255, 255, 255, 0.2);
    }
    // left voice: still readable, greyed
    &.away .dm-tab-name {
      opacity: 0.5;
    }
    &.empty {
      cursor: default;
      opacity: 0.6;
      background: none;
    }
    small {
      opacity: 0.6;
      font-size: 75%;
    }
    .dm-badge {
      top: 50%;
      right: 6px;
      transform: translateY(-50%);
    }
  }
  .dm-tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.dm-thread {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.dm-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 4px 6px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 5px;
}

.dm-empty {
  margin: auto;
  opacity: 0.6;
  text-align: center;
}

.dm-msg {
  max-width: 75%;
  align-self: flex-start;
  text-align: left;
  .dm-from {
    font-size: 75%;
    opacity: 0.7;
    margin: 0 4px 2px;
    span {
      opacity: 0.7;
      margin-left: 4px;
    }
  }
  .dm-text {
    padding: 6px 10px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.12);
    white-space: pre-wrap;
    word-break: break-word;
  }
  // Storytellers' messages are red-tinted, players' blue-tinted
  &.st .dm-text {
    background: rgba(140, 20, 20, 0.55);
  }
  &:not(.st) .dm-text {
    background: rgba(31, 101, 255, 0.35);
  }
  &.mine {
    align-self: flex-end;
    text-align: right;
  }
}

.dm-input {
  display: flex;
  gap: 8px;
  align-items: stretch;
  margin-top: 8px;
  textarea {
    flex: 1 1 auto;
    background: transparent;
    color: white;
    font-family: inherit;
    font-size: 100%;
    line-height: 1.3;
    border: 1px solid rgba(255, 255, 255, 0.5);
    border-radius: 5px;
    padding: 6px 8px;
    resize: none;
    outline: none;
    &:focus {
      border-color: rgba(255, 255, 255, 0.8);
    }
  }
  .button {
    margin: 0;
    padding: 0 16px;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }
}

// phones (sideways): tabs narrower
@media screen and (max-height: 500px) and (orientation: landscape) {
  .dm-body,
  .dm-body.host {
    width: 85vw;
    height: 60vh;
  }
  .dm-tabs {
    flex-basis: 130px;
  }
}
</style>

<style lang="scss">
// the unread count on the Messages buttons and tabs
.dm-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #d10000;
  color: white;
  font-size: 12px;
  font-weight: bold;
  line-height: 18px;
  text-align: center;
  box-shadow: 0 0 4px black;
  pointer-events: none;
}
.sheets-menu li {
  position: relative;
}
</style>
