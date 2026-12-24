import { Router } from 'minahasa';

const router = new Router();

router.get('/', (_, response) => {
  response.status(200).json({
    success: true,
  });
});

export default router;
