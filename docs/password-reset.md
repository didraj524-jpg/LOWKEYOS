# Manual account recovery

CampusOS can recover accounts without an email sender or paid email service. An admin must verify the student's identity through a trusted campus channel before issuing a code.

## Student steps

1. On the sign-in page, choose **Forgot password?** and submit the account email. A short optional message can help admins locate the request. Do not include a password, one-time code, or sensitive ID details.
2. Contact a CampusOS admin through a campus channel already known to the student. The site does not send an email or reveal whether the submitted address belongs to an account.
3. After the admin verifies the student's identity, the admin gives them the recovery code privately.
4. Open **Have a recovery code?**, enter the account email, code, and a new password. The code works once and expires after 30 minutes.

## Admin steps

1. Open **Admin tools → Account recovery** and review the pending request.
2. Verify identity out of band using a trusted campus channel or in person. Do not rely only on details supplied in the recovery request. Never ask for the current password or another account's security code.
3. Choose **Verify & issue code**. CampusOS displays the code once. Give it to the verified student through the trusted channel. Do not post it in the public Campus Board.
4. If identity cannot be verified, deny the request. If a code expired or was exposed, verify the student again and issue a replacement; this invalidates the earlier code.

Codes are generated with secure randomness and only their SHA-256 hashes are stored in Neon. Successful recovery changes the password and invalidates the user's existing CampusOS sessions. Requests are rate limited and the response shown to students is the same whether or not the email matches an account.

This manual method costs no extra service fee, but requires an admin to handle each request and safely deliver the code.
