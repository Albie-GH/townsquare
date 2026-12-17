<template>
  <div
    class="chat-prompts"
    v-if="voice.joined || voice.disconnected || voice.reconnecting"
  >
    <!-- voice dropped by itself: trying again quietly, then asking -->
    <div class="prompt notice" v-if="!voice.joined && voice.reconnecting">
      Reconnecting...
    </div>
    <div class="prompt" v-else-if="!voice.joined">
      <div class="text">Voice disconnected</div>
      <div class="buttons">
        <div class="button townsfolk" @click="reconnect">Reconnect</div>
        <div class="button" @click="dismissDisconnected">Dismiss</div>
      </div>
    </div>
    <template v-else>
    <!-- the chat timer is about to close the room you're in (the bell is ringing) -->
    <div class="prompt notice closing" v-if="closingIn > 0">
      Private Room is closing in {{ closingIn }}
    </div>
    <!-- Storytellers: the discussion timer ran out, stays until answered -->
    <div class="prompt" v-if="voice.talkDone">
      <div class="text">The discussion timer has run out</div>
      <div class="buttons">
        <div class="button townsfolk" @click="dismissTalkDone">OK</div>
      </div>
    </div>
    <!-- your request is waiting because they are in a chat -->
    <div class="prompt" v-if="onHold">
      <div class="text">You are on hold</div>
      <div class="buttons">
        <div class="button demon" @click="cancelHold">Cancel</div>
      </div>
    </div>
    <div class="prompt notice" v-else-if="noticeText">{{ noticeText }}</div>
    <!-- people coming into rooms -->
    <template v-for="t in voice.toasts">
      <!-- a new direct message: open it from here -->
      <div class="prompt toast" v-if="t.kind === 'dm'" :key="'t' + t.id">
        <div class="text">{{ toastText(t) }}</div>
        <div class="buttons">
          <div class="button townsfolk" @click="openDm(t)">Open</div>
        </div>
      </div>
      <div class="prompt notice toast" v-else :key="'t' + t.id">
        {{ toastText(t) }}
      </div>
    </template>
    <div class="prompt" v-for="req in voice.incoming" :key="req.id">
      <div class="text">{{ text(req) }}</div>
      <div class="buttons">
        <div
          class="button townsfolk"
          v-if="req.hold && canAdd(req)"
          @click="answer(req, 'accept')"
        >
          Add to room
        </div>
        <div class="button townsfolk" v-else-if="!req.hold" @click="answer(req, 'accept')">
          Accept
        </div>
        <div class="button demon" @click="answer(req, 'decline')">Decline</div>
        <div class="button" v-if="req.kind === 'join'" @click="answer(req, 'wait')">
          Wait
        </div>
      </div>
    </div>
    </template>
  </div>
</template>

<script>
import voice from "../voice";
import chatNames from "./chatNames";

export default {
  mixins: [chatNames],
  data() {
    return { now: Date.now(), clock: null };
  },
  mounted() {
    this.clock = setInterval(() => (this.now = Date.now()), 200);
  },
  beforeDestroy() {
    clearInterval(this.clock);
  },
  computed: {
    // seconds until the chat timer closes your room, in the last 5 seconds only
    // (private Storyteller chats don't close with the timer)
    closingIn() {
      if (!this.voice.timerActive || !this.myChat || this.myChat.whisper) return 0;
      const left = Math.ceil((this.voice.timerEnd - this.now) / 1000);
      return left > 0 && left <= 5 ? left : 0;
    },
    // a private chat with the Storyteller, only you (and they) see this
    whisper() {
      return this.myChat && this.myChat.whisper ? this.myChat : null;
    },
    whisperText() {
      if (!this.whisper) return "";
      const me = this.$store.state.session.playerId;
      if (!this.voice.isHost) return "Private chat with the Storyteller";
      const names = this.whisper.members
        .filter(id => id !== me)
        .map(id => this.nameOf(id));
      return `Private chat with ${names.join(", ")}`;
    },
    onHold() {
      return !!this.voice.notice && this.voice.notice.status === "hold";
    },
    noticeText() {
      const n = this.voice.notice;
      if (!n) return "";
      const who = n.who ? this.nameOf(n.who) : "";
      switch (n.status) {
        case "sent":
          return n.num
            ? `Asked to join Room ${n.num}...`
            : `Chat request sent to ${who}...`;
        case "accepted":
          return n.num ? `You're now in Room ${n.num}` : "Private chat started";
        case "cohost":
          return "You're now the co-Storyteller";
        case "ghost":
          return "Using ghost vote";
        case "declined":
          return `${who} declined`;
        case "wait":
          return `${who} asked you to wait`;
        case "expired":
          return "Chat request expired";
        default:
          return "";
      }
    }
  },
  methods: {
    // "Room 2", "a Storyteller Room" or "a public Storyteller Room"
    roomName(t) {
      if (!t.whisper) return `Room ${t.num}`;
      return t.seen ? "a public Storyteller Room" : "a Storyteller Room";
    },
    toastText(t) {
      const names = (t.who || []).map(id => this.nameOf(id));
      const list =
        names.length > 1
          ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1]
          : names[0] || "";
      if (t.kind === "dm") {
        return t.fromSt
          ? `New message from ${t.stName || "the Storyteller"}`
          : `New message from ${list}`;
      }
      const room = this.roomName(t);
      if (t.kind === "pulled") {
        return `The Storyteller brought you into ${room}`;
      }
      if (t.kind === "joined") {
        return `${list} joined ${t.whisper ? "your Storyteller Room" : room}`;
      }
      // entered
      return list ? `You're in ${room} with ${list}` : `You're in ${room}`;
    },
    // on hold you can pull them into your chat, unless it is a private
    // Storyteller chat (only the Storyteller adds people to those)
    canAdd(req) {
      if (req.kind === "st") return true;
      return !!this.myChat && !this.myChat.whisper;
    },
    cancelHold() {
      voice.cancelRequest(this.voice.notice.id);
    },
    text(req) {
      const who = this.nameOf(req.from);
      if (req.hold && !this.canAdd(req)) {
        return `${who} is waiting to chat with you when you're free`;
      }
      if (req.kind === "invite") return `${who} invited you to Room ${req.num}`;
      if (req.kind === "join") return `${who} wants to join Room ${req.num}`;
      if (req.kind === "st") return `${who} wants a private chat with you`;
      if (req.kind === "cohost") {
        return `${req.name || who} wants to be your co-Storyteller`;
      }
      return `${who} wants to chat privately`;
    },
    openDm(t) {
      voice.dismissToast(t.id);
      if (this.voice.isHost) voice.state.dmTab = t.pid;
      if (!this.$store.state.modals.messages) {
        this.$store.commit("toggleModal", "messages");
      }
    },
    endWhisper() {
      if (this.voice.isHost) voice.endWhisper();
      else voice.leaveChat();
    },
    answer(req, answer) {
      voice.respond(req.id, answer);
    },
    reconnect() {
      voice.reconnect();
    },
    dismissTalkDone() {
      voice.dismissTalkDone();
    },
    dismissDisconnected() {
      voice.dismissDisconnected();
    }
  }
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.chat-prompts {
  position: absolute;
  top: 35%;
  left: 50%;
  transform: translateX(-50%);
  z-index: 70;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;

  .prompt {
    padding: 6px 12px;
    text-align: center;
    background: rgba(0, 0, 0, 0.7);
    border: 3px solid red;
    border-radius: 10px;
    box-shadow: 0 0 8px red;
    white-space: nowrap;

    &.notice {
      pointer-events: none;
      opacity: 0.9;
    }
    &.closing {
      font-size: 120%;
      font-variant-numeric: tabular-nums;
    }
    .buttons {
      display: flex;
      justify-content: center;
      gap: 6px;
      margin-top: 4px;
      .button {
        margin: 0;
        padding: 2px 10px;
        font-size: 90%;
      }
    }
  }
}
</style>
