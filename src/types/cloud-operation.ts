/** What the Admin says while an operation of its own has a Cloud down. `kind`: one of CLOUD_OPERATION_KINDS, or a newer
 * one this app reads as "restarting"; `until`: its own deadline, past which the Admin's alert has gone out; `expectedAt`:
 * its usual time (an update, its rollback or a resize), past which it is "taking longer than usual"; `backup`: the update
 * backs the whole Cloud up first; `bigger`: a resize to a bigger size. Times in epoch ms. */
export interface CloudOperation { kind: string; since: number; until: number; expectedAt?: number; backup?: true; bigger?: true }
