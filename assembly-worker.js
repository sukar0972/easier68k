import { parentPort, workerData } from 'node:worker_threads';
import { assembleApi } from './assembler.js';

parentPort.postMessage(await assembleApi(workerData));
