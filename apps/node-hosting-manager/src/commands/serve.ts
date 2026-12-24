import createApp from '../app.js';
import createConfig from '../config.js';

const serve = async () => {
  try {
    const config = createConfig();
    const app = createApp(config);

    await app.listen();
  } catch (error) {
    console.error(error);
  }
};

export default serve;
