/** Why an unattended run did not start because of its cloud computer, and the note on one that finished unsure of it. A
 * scheduled run that met `noWake` is tried again a few times first (server/routine-wake-retry.ts). */
export const RUN_COMPUTER_LINES = {
  waking: "Waiting for its cloud computer to wake and answer",
  noWake: "The cloud computer did not wake, so this run did not start. The next scheduled run tries again.",
  wakeRefused: "The cloud computer did not wake because its provider refused to start it, so this run did not start. The next scheduled run tries again.",
  noAnswer: "The cloud computer did not answer in time, so this run did not start. The next scheduled run tries again.",
  afterRestart: "The cloud computer did not answer after a restart, so this run did not start. The next scheduled run tries again; Restart computer or Replace computer in the computer panel fixes it sooner.",
  personBusy: "The cloud computer is not answering, and it was not restarted because someone is using it, so this run did not start. The next scheduled run tries again.",
  restartLimited: "The cloud computer is not answering, and it was already restarted within the last hour, so this run did not start. The next scheduled run tries again.",
  shared: "The team's shared cloud computer is not answering, so this run did not start. A team admin can look at it in the Team map.",
  diskStillFull: "This run started with its cloud computer's disk still almost full, after ORIN removed what it safely could. Check that what the run did is complete, and free space on the computer.",
  lastCallUnanswered: "This run finished, but its last cloud computer call got no answer, so check that what it did on the computer is complete. It was not run again.",
} as const;
