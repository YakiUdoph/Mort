/** Runs Mort against SIMULATED Hevy data on its own ports, with nothing saved. For looking at screens only. */
import { createNodeApp } from '../src/node.ts';
import { fixtureConfig } from '../test/support/browser.ts';
import { fullBody, pushDay, startFakeHevy, startOldHost } from '../test/support/fake-hevy.ts';

const [appPort, hevyPort] = [4320, 4321];
const hevy = await startFakeHevy(hevyPort);
const oldHost = await startOldHost(hevy.url, 4322);
const main = hevy.add('user-a', 'Full Body', fullBody());
hevy.add('user-a', 'Push', pushDay());
hevy.onEdit = () => hevy.edit(main, (r) => r.exercises[0]!.sets.push({ ...r.exercises[0]!.sets[0]! }));
createNodeApp(fixtureConfig(appPort, hevy.url, oldHost.url)).server.listen(appPort, 'localhost', () => {
  console.log(`FIXTURE app:                 http://localhost:${appPort}`);
  console.log(`Add a set to the main routine: http://localhost:${hevyPort}/fixture/add-set`);
});
