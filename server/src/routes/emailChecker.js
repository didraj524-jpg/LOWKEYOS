
import { Router } from 'express';
import { resolveMx } from 'node:dns/promises';

const router = Router();

router.post('/', async (req, res) => {
  try {
    const email = req.body?.email?.trim().toLowerCase();

    // 1. Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!email || email.length > 254 || !emailRegex.test(email)) {
      return res.status(400).json({
        valid: false,
        formatValid: false,
        domainExists: false,
        mxRecordsFound: false,
        mailboxVerified: false,
        message: 'Invalid email format.'
      });
    }

    // 2. Extract domain
    const domain = email.split('@')[1];

    // 3. Check domain mail records
    try {
      const records = await resolveMx(domain);

      if (records.length > 0) {
        return res.json({
          valid: true,
          email,
          domain,
          formatValid: true,
          domainExists: true,
          mxRecordsFound: true,
          mailboxVerified: false,
          message: 'Email format is valid and domain has mail records.'
        });
      }

      return res.json({
        valid: false,
        email,
        domain,
        formatValid: true,
        domainExists: true,
        mxRecordsFound: false,
        mailboxVerified: false,
        message: 'No mail records found for this domain.'
      });

    } catch (dnsError) {
      console.error('DNS lookup error:', dnsError.code);

      return res.json({
        valid: false,
        email,
        domain,
        formatValid: true,
        domainExists: false,
        mxRecordsFound: false,
        mailboxVerified: false,
        message: 'Could not find mail records for this domain.'
      });
    }

  } catch (error) {
    console.error('Email checker error:', error);

    return res.status(500).json({
      valid: false,
      message: 'Internal server error.'
    });
  }
});

export default router;
