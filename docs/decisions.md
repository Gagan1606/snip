line 21 - im fine  with typescript
line 31 - focus on fast rediect than no click count loss
line 62 - reuse a code only if it is hard deleted, if it still exists after a soft delete, steer clear of it
line 73 - go ahead w proposed strategy
line 114 - there is no tenant situation here, just make sure all the users' data is seperated
line 136 - link expiry is optional and is chosen by the user, if it is null, the link never expires
line 137 - a bounded stale window is fine, go ahead w that
line 138 - fail open when redis is down for redirect endpoint
- provide docker compose creds
- 

line 169 - resort to an appropriate reention limit, we are fine with losing a few clicks
line 171 - ill provide the exact domain name just before coding, for now js make sure system and development is agnostic to domain name
line 172 - propse ci checks for this project, and suitable providers