<template>
  <Modal class="quiz" v-if="modals.quiz" @close="toggleModal('quiz')">
    <font-awesome-icon
      @click="toggleModal('reference')"
      icon="address-card"
      class="toggle"
      title="Back to the Character Reference"
    />
    <h3>
      Character Quiz
      <span class="streak" :class="{ hot: streak > 0 }">Streak x{{ streak }}</span>
    </h3>
    <p class="question">Which character's ability is correct?</p>
    <ul class="options" v-if="options.length">
      <li
        v-for="(option, index) in options"
        :key="option.role.id + index"
        :class="[
          option.role.team,
          {
            picked: picked === index,
            correct: answered && option.correct,
            wrong: answered && picked === index && !option.correct,
            answered
          }
        ]"
        @click="pick(index)"
      >
        <span class="icon" :style="iconStyle(option.role)"></span>
        <div class="role">
          <span class="name">{{ option.role.name }}</span>
          <span class="ability">{{ option.ability }}</span>
          <span class="actual" v-if="answered && !option.correct">
            <b>Actually:</b> {{ option.role.ability }}
          </span>
        </div>
      </li>
    </ul>
    <p class="empty" v-else>There aren't enough characters for a quiz.</p>
    <div class="result" v-if="answered">
      <span v-if="wasRight" class="right">Correct!</span>
      <span v-else class="wrong-text">Not quite. Streak reset.</span>
      <div class="button townsfolk" ref="next" @click="next">Next question</div>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import { mapMutations, mapState } from "vuex";

const shuffle = list => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
const random = list => list[Math.floor(Math.random() * list.length)];

export default {
  components: { Modal },
  data() {
    return {
      options: [], // [{ role, ability, correct }]
      picked: -1,
      lastRoleId: ""
    };
  },
  computed: {
    ...mapState(["modals", "roles", "grimoire"]),
    streak() {
      return this.$store.state.session.quizStreak || 0;
    },
    answered() {
      return this.picked >= 0;
    },
    wasRight() {
      return this.answered && this.options[this.picked].correct;
    },
    // the characters on this script (the same ones the reference sheet shows),
    // or every character if the script is too small
    pool() {
      const usable = role =>
        role.id &&
        role.ability &&
        role.team !== "traveler" &&
        role.team !== "fabled";
      const script = [...this.roles.values()].filter(usable);
      if (script.length >= 4) return script;
      return [...this.$store.getters.rolesJSONbyId.values()].filter(usable);
    }
  },
  watch: {
    "modals.quiz"(open) {
      if (!open) return;
      // every time the quiz opens, the streak starts again from 0
      if (this.streak) this.$store.commit("session/setQuizStreak", 0);
      this.newQuestion();
    }
  },
  methods: {
    ...mapMutations(["toggleModal"]),
    iconStyle(role) {
      let url = role.image && this.grimoire.isImageOptIn ? role.image : "";
      if (!url) {
        try {
          url = require("../../assets/icons/" + (role.imageAlt || role.id) + ".png");
        } catch (e) {
          url = role.image || "";
        }
      }
      return url ? { backgroundImage: `url(${url})` } : {};
    },
    // one character with its own ability, two with another character's ability
    newQuestion() {
      this.picked = -1;
      const pool = this.pool;
      if (pool.length < 3) {
        this.options = [];
        return;
      }
      let chosen = shuffle(pool).slice(0, 3);
      // don't ask about the same character twice in a row
      if (chosen[0].id === this.lastRoleId) chosen = [chosen[1], chosen[0], chosen[2]];
      const [answer, ...others] = chosen;
      this.lastRoleId = answer.id;
      const shown = [answer.ability];
      const options = [{ role: answer, ability: answer.ability, correct: true }];
      others.forEach(role => {
        const candidates = pool.filter(
          r => r.id !== role.id && r.ability !== role.ability && !shown.includes(r.ability)
        );
        const ability = random(candidates).ability;
        shown.push(ability);
        options.push({ role, ability, correct: false });
      });
      this.options = shuffle(options);
    },
    pick(index) {
      if (this.answered) return;
      this.picked = index;
      const streak = this.options[index].correct ? this.streak + 1 : 0;
      this.$store.commit("session/setQuizStreak", streak);
      this.$nextTick(() => this.$refs.next && this.$refs.next.scrollIntoView({ block: "nearest" }));
    },
    next() {
      this.newQuestion();
    }
  }
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

.toggle {
  position: absolute;
  left: 20px;
  top: 15px;
  cursor: pointer;
  &:hover {
    color: red;
  }
}

h3 {
  margin: 0 40px 4px;
}

.streak {
  display: inline-block;
  margin-left: 10px;
  padding: 0 10px;
  border-radius: 12px;
  font-size: 70%;
  vertical-align: middle;
  background: rgba(255, 255, 255, 0.15);
  &.hot {
    background: #d4a017;
    color: black;
  }
}

.question {
  margin: 0 0 10px;
  opacity: 0.8;
}

.options {
  list-style: none;
  margin: 0 auto;
  padding: 0;
  width: 600px;
  max-width: 100%;
  align-self: center;
  li {
    display: flex;
    width: 100%;
    box-sizing: border-box;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
    padding: 6px 10px;
    border: 2px solid rgba(255, 255, 255, 0.25);
    border-radius: 10px;
    text-align: left;
    cursor: pointer;
    transition: border-color 150ms, background 150ms;
    &:hover:not(.answered) {
      border-color: white;
      background: rgba(255, 255, 255, 0.08);
    }
    &.answered {
      cursor: default;
    }
    &.correct {
      border-color: #3ddc84;
      background: rgba(61, 220, 132, 0.15);
    }
    &.wrong {
      border-color: $demon;
      background: rgba(206, 1, 0, 0.2);
    }
  }
  .icon {
    width: 64px;
    height: 64px;
    flex-shrink: 0;
    background-size: cover;
    background-position: center;
  }
  .role {
    flex-grow: 1;
  }
  .name {
    display: block;
    font-weight: bold;
  }
  .townsfolk .name {
    color: $townsfolk;
  }
  .outsider .name {
    color: $outsider;
  }
  .minion .name {
    color: $minion;
  }
  .demon .name {
    color: $demon;
  }
  .ability {
    font-size: 90%;
  }
  .actual {
    display: block;
    margin-top: 4px;
    font-size: 80%;
    opacity: 0.7;
  }
}

.empty {
  opacity: 0.7;
}

.result {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin-top: 4px;
  .right {
    color: #3ddc84;
    font-weight: bold;
  }
  .wrong-text {
    color: #ff6b6b;
    font-weight: bold;
  }
  .button {
    margin: 0;
  }
}
</style>
