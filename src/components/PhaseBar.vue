<template>
  <div
    class="phase-bar"
    :class="[
      voice.phase,
      { ticking: timerShown, editable: canEdit, open: isMenuOpen }
    ]"
    :title="canEdit ? 'Set the phase or start a timer' : ''"
    @click="toggleMenu"
  >
    <span class="phase">
      <font-awesome-icon :icon="icon" />
      {{ label }}
    </span>
    <span
      class="timer"
      v-if="timerShown"
      :class="{ low: seconds <= 30, paused: voice.talkPaused }"
    >
      <font-awesome-icon icon="clock" />
      {{ clock }}
    </span>
    <!-- Storytellers only: how long this night has taken so far -->
    <span
      class="timer"
      v-if="voice.nightStart && canEdit"
      title="How long this night has taken (only Storytellers see this)"
    >
      <font-awesome-icon icon="clock" />
      {{ nightClock }}
    </span>
    <!-- Storytellers: pause / resume and stop the discussion timer -->
    <span class="controls" v-if="voice.talkActive && canEdit" @click.stop>
      <span
        class="control"
        :title="voice.talkPaused ? 'Resume the timer' : 'Pause the timer'"
        @click="toggleTalk"
      >
        <font-awesome-icon :icon="voice.talkPaused ? 'play' : 'pause'" />
      </span>
      <span class="control" title="Stop the timer" @click="stopTalk">
        <font-awesome-icon icon="stop" />
      </span>
    </span>
    <!-- Storyteller only: phase and chat timer -->
    <transition name="fold">
      <ul class="phase-menu" v-if="isMenuOpen && canEdit" @click.stop>
        <li class="headline">Set phase</li>
        <li
          v-for="p in phases"
          :key="p.id"
          :class="{ current: voice.phase === p.id }"
          @click="setPhase(p.id)"
        >
          <font-awesome-icon :icon="p.icon" />{{ p.label }}
          <em v-if="voice.phase === p.id">(current)</em>
        </li>
        <!-- the nomination phase has the discussion timer instead of the chat timer -->
        <template v-if="voice.phase === 'dusk'">
          <li class="headline">Discussion timer</li>
          <li v-if="voice.talkActive" @click="stopTalk">
            <font-awesome-icon icon="clock" />Stop discussion timer
          </li>
          <li v-else @click="startTalk" :class="{ disabled: !voice.joined }">
            <font-awesome-icon icon="clock" />Start discussion timer
          </li>
        </template>
        <template v-else>
          <li class="headline">Chat timer</li>
          <li v-if="voice.timerActive" @click="stopTimer">
            <font-awesome-icon icon="clock" />Stop chat timer
          </li>
          <li
            v-else
            @click="startTimer"
            :class="{ disabled: voice.phase !== 'day' || !voice.joined }"
          >
            <font-awesome-icon icon="clock" />Start chat timer
          </li>
        </template>
        <li class="headline">Music</li>
        <li
          v-for="t in tracks"
          :key="t.id"
          v-show="music.track !== t.id"
          @click="startTrack(t.id)"
          :class="{ disabled: !voice.joined }"
        >
          <font-awesome-icon icon="volume-up" />Play {{ t.label }}
        </li>
        <li v-if="music.playing" @click="stopMusic">
          <font-awesome-icon icon="volume-mute" />{{
            music.track === "nomination"
              ? "Stop nomination music"
              : music.track === "night"
              ? "Stop night music"
              : "Stop wake-up music"
          }}
        </li>
      </ul>
    </transition>
  </div>
</template>

<script>
import { mapState } from "vuex";
import voice from "../voice";
import { music } from "../sounds";

export default {
  data() {
    return {
      voice: voice.state,
      music,
      tracks: [
        { id: "wake", label: "wake-up music" },
        { id: "nomination", label: "nomination music" },
        { id: "night", label: "night music" }
      ],
      now: Date.now(),
      timer: null,
      isMenuOpen: false,
      phases: [
        { id: "day", label: "Day", icon: "sun" },
        // still "dusk" in the code and on the voice server
        { id: "dusk", label: "Nomination", icon: "cloud-sun" },
        { id: "night", label: "Night", icon: "moon" },
        { id: "end", label: "End of Game", icon: "flag-checkered" }
      ]
    };
  },
  computed: {
    ...mapState(["session"]),
    // only the Storyteller can change the phase or run the chat timer
    canEdit() {
      return !this.session.isSpectator;
    },
    current() {
      return this.phases.find(p => p.id === this.voice.phase) || this.phases[0];
    },
    icon() {
      return this.current.icon;
    },
    label() {
      return this.current.label;
    },
    // the chat timer (day) or the discussion timer (nomination phase)
    timerShown() {
      return this.voice.timerActive || this.voice.talkActive;
    },
    seconds() {
      const { talkActive, talkPaused, talkLeft, talkEnd, timerEnd } = this.voice;
      const left = talkPaused
        ? talkLeft
        : (talkActive ? talkEnd : timerEnd) - this.now;
      return Math.max(0, Math.ceil(left / 1000));
    },
    clock() {
      return this.format(this.seconds);
    },
    nightClock() {
      const passed = this.now - this.voice.nightStart;
      return this.format(Math.max(0, Math.floor(passed / 1000)));
    }
  },
  methods: {
    format(seconds) {
      const s = seconds % 60;
      return `${Math.floor(seconds / 60)}:${s < 10 ? "0" : ""}${s}`;
    },
    toggleMenu() {
      if (this.canEdit) this.isMenuOpen = !this.isMenuOpen;
    },
    onDocClick(event) {
      if (this.isMenuOpen && !this.$el.contains(event.target)) {
        this.isMenuOpen = false;
      }
    },
    // Switches the shared phase, and the grimoire's night flag to match
    setPhase(phase) {
      this.isMenuOpen = false;
      voice.setPhase(phase);
      // leaving the End of Game: turn every revealed role back over
      if (phase !== "end") {
        this.$store.state.players.players.forEach(player => {
          if (player.revealed) {
            this.$store.commit("players/update", {
              player,
              property: "revealed",
              value: ""
            });
          }
        });
      }
      const night = phase === "night";
      if (!!this.$store.state.grimoire.isNight !== night) {
        this.$store.commit("toggleNight", night);
        if (night) this.$store.commit("session/setMarkedPlayer", -1);
      }
    },
    // fades in one of the music tracks for everyone (replacing whatever plays)
    startTrack(track) {
      if (!this.voice.joined) return;
      this.isMenuOpen = false;
      voice.startMusicAll(track);
    },
    // stops the music for everyone
    stopMusic() {
      this.isMenuOpen = false;
      voice.stopMusicAll();
    },
    startTimer() {
      if (this.voice.phase !== "day" || !this.voice.joined) return;
      this.isMenuOpen = false;
      const input = prompt("Chat timer length in minutes", "5");
      const minutes = parseFloat(input);
      if (minutes > 0) voice.startTimer(minutes * 60);
    },
    stopTimer() {
      this.isMenuOpen = false;
      voice.stopTimer();
    },
    startTalk() {
      if (this.voice.phase !== "dusk" || !this.voice.joined) return;
      this.isMenuOpen = false;
      const input = prompt("Discussion timer length in minutes", "5");
      const minutes = parseFloat(input);
      if (minutes > 0) voice.startTalk(minutes * 60);
    },
    toggleTalk() {
      voice.pauseTalk(!this.voice.talkPaused);
    },
    stopTalk() {
      this.isMenuOpen = false;
      voice.stopTalk();
    }
  },
  mounted() {
    this.timer = setInterval(() => (this.now = Date.now()), 250);
    document.addEventListener("click", this.onDocClick);
  },
  beforeDestroy() {
    clearInterval(this.timer);
    document.removeEventListener("click", this.onDocClick);
  }
};
</script>

<style scoped lang="scss">
.phase-bar {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 4px 18px;
  font-size: 130%;
  line-height: 130%;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 10px;
  box-shadow: 0 0 8px black;
  pointer-events: none;
  white-space: nowrap;

  // only the Storyteller can click the bar
  &.editable {
    pointer-events: auto;
    cursor: pointer;
    &:hover,
    &.open {
      box-shadow: 0 0 8px red;
    }
  }

  &.day .phase svg {
    color: #ffd000;
  }
  &.dusk .phase svg {
    color: #ff9a3d;
  }
  &.night .phase svg {
    color: #8fb4ff;
  }
  &.end .phase svg {
    color: #e0e0e0;
  }
  .timer {
    font-weight: bold;
    font-variant-numeric: tabular-nums;
    &.low {
      color: #ff6b6b;
    }
    &.paused {
      opacity: 0.5;
    }
  }
  .controls {
    display: flex;
    gap: 10px;
    margin-left: -6px;
    .control {
      padding: 0 4px;
      cursor: pointer;
      &:hover {
        color: red;
      }
      svg {
        margin: 0;
      }
    }
  }
  svg {
    margin-right: 4px;
  }

  .phase-menu {
    position: absolute;
    left: 0;
    top: 100%;
    margin: 6px 0 0;
    padding: 2px 8px;
    list-style: none;
    text-align: left;
    font-size: 75%;
    line-height: 140%;
    background: rgba(0, 0, 0, 0.85);
    border: 3px solid #000;
    border-radius: 10px;
    box-shadow: 0 0 5px rgba(0, 0, 0, 0.5);
    cursor: default;

    li {
      cursor: pointer;
      &:hover {
        color: red;
      }
      &.headline {
        cursor: default;
        text-align: center;
        opacity: 0.7;
        font-size: 85%;
        &:hover {
          color: inherit;
        }
      }
      &.current {
        color: #3ddc84;
      }
      &.disabled {
        cursor: not-allowed;
        opacity: 0.5;
        &:hover {
          color: inherit;
        }
      }
    }
  }
}
</style>
