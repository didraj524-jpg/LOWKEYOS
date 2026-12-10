
import { Router } from 'express';
import { resolveMx } from 'node:dns/promises';

const router = Router();

router.post('/', async (req, res) => {
  try {
    const email = req.body?.email?.trim().toLowerCase();

    // 1. Check email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!email || email.length > 254 || !emailRegex.test(email)) {
      return res.status(400).json({
        valid: false,
        message: 'Invalid email format.'
      });
    }

    // 2. Extract domain
    const domain = email.split('@')[1];

    // 3. Check MX records
    try {
      const records = await resolveMx(domain);

      if (records.length > 0) {
        return res.json({
          valid: true,
          email,
          domain,
          formatValid: true,
          mxRecordsFound: true,
          mailboxVerified: false,
          message: 'Email format is valid and domain has mail records.'
        });
      }

    } catch (error) {
      return res.json({
        valid: false,
        email,
        domain,
        formatValid: true,
        mxRecordsFound: false,
        mailboxVerified: false,
        message: 'No MX records found for this domain.'
      });
    }

  } catch (error) {
    console.error('Email checker error:', error);

    return res.status(500).json({
      message: 'Internal server error.'
    });
  }
});

export default router;
