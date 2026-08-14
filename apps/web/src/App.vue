<script setup lang="ts">
import { computed } from "vue";
import { useGameStore } from "./stores/game";
import MainMenu from "./components/MainMenu.vue";
import SetupScreen from "./components/SetupScreen.vue";
import GameScreen from "./components/GameScreen.vue";

const store = useGameStore();
store.init();

const screen = computed(() => store.screen);
</script>

<template>
  <MainMenu v-if="screen === 'menu'" />
  <SetupScreen v-else-if="screen === 'setup'" />
  <GameScreen v-else-if="screen === 'game'" />
</template>
