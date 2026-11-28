# Online demo deploy karna

Maqsad: aik link jo kisi bhi laptop, tablet ya phone ke browser mein khul jaye, aur wahi demo dikhe jo
laptop par chalta hai (one-click station buttons + sample data). Laptop on rakhne ki zaroorat nahi.

Project ab **aik hi service** ban kar chalta hai: website + API + live sync. Root ka `Dockerfile` sab kuch
build karta hai, is liye jo bhi host Docker chalata hai us par yeh chalega.

## 1. Code GitHub par daalein

1. github.com par account banayein aur aik **private** repository banayein.
2. Project ko us repo mein push karein (yeh kaam Claude se karwa sakte hain; GitHub login aap khud karenge).

`backend/.env`, `backend/data/` aur `node_modules` repo mein nahi jaate (`.gitignore`), yani aap ka asli data
aur secrets laptop par hi rehte hain.

## 2. Host chunein

| | Render (Free) | Render (paid) ya Railway |
|---|---|---|
| Kharcha | Muft | Mahana fees (site par check karein) |
| Sona (sleep) | 15 minute koi na aaye to so jata hai; agla visitor ~1 minute intezar karta hai | Hamesha jagta hai |
| Data | Har restart par saaf (orders, members dobara sample se shuru) | Disk/Volume `/data` par lagayein to mehfooz |

Demo dikhane ke liye **Render Free se shuru karein**. Demo se 2–3 minute pehle link khol lein taake server
jag jaye. Jab data mehfooz rakhna ho ya asli restaurant mein lagana ho, paid plan + disk lein.

### Render

1. render.com par GitHub se sign in karein → **New → Web Service** → apni repo chunein.
2. Language: **Docker** (Dockerfile khud mil jati hai). Instance type: Free.
3. Health check path: `/api/health`
4. Neeche wale Environment Variables daalein, phir **Deploy**.
5. (Paid plan par) **Disks → Add Disk**, mount path `/data`.

### Railway

1. railway.com par GitHub se sign in → **New Project → Deploy from GitHub repo**.
2. Service → **Variables** mein neeche wale variables daalein.
3. Service par right-click → **Attach Volume**, mount path `/data`.
4. **Settings → Networking → Generate Domain**.

Dockerfile mein `VOLUME` line jaan-boojh kar nahi hai: Railway usay qabool nahi karta.

## 3. Environment Variables

| Naam | Value |
|---|---|
| `HOSTED_DEMO` | `true` |
| `SESSION_SECRET` | 32+ random characters (neeche command) |
| `DEMO_ACCESS_CODE` | Koi bhi code jo aap client ko batayenge, e.g. aik lafz + number. Khali chhorein to link wala har shakhs andar aa sakta hai. |

`SESSION_SECRET` banane ke liye (jo line nikle woh copy kar lein, kisi ko na dikhayein):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`DATABASE_URL` **na** lagayein: us ke saath demo mode band ho jata hai. `HOST`, `PORT`, `TRUST_PROXY`,
`FRONTEND_DIST` aur `/data` ke paths Dockerfile khud set karta hai.

## 4. Demo kaise dikhayein

1. Host ka diya hua link kholein (e.g. `https://aap-ka-naam.onrender.com`).
2. Login page par access code likhein (aik browser mein sirf aik baar, 30 din yaad rehta hai).
3. Station ka button dabayein: Waiter, Kitchen, Cashier, Admin…
4. Do devices par alag stations khol kar live order flow dikhayein.

## 5. Asli restaurant ke liye (demo nahi)

**Sab se asaan tareeqa (Render Blueprint):** repo mein `render.yaml` hai jo service, 1 GB disk (`/data`),
health check aur `SESSION_SECRET` khud bana deta hai. render.com → **New → Blueprint** → yeh repo chunein →
`STAFF_USERNAME`, `STAFF_NAME`, `STAFF_PASSWORD` (12+ characters) likhein → **Apply**. Deploy ke baad
`STAFF_PASSWORD` service ke Environment se hata dein. Neeche wahi qadam haath se karne ka tareeqa hai.

Upar wala tareeqa sirf dikhane ke liye hai. Asli restaurant ke liye yeh farq rakhein:

1. **Data mehfooz rakhne wali disk zaroori hai.** Free plan har restart par data saaf kar deta hai, is liye asli
   kaam ke liye paid plan + Disk/Volume `/data` par lagana lazmi hai (qeemat host ki site par dekh lein).
2. **`HOSTED_DEMO` aur `DEMO_ACCESS_CODE` na lagayein.** In ke baghair one-click buttons band rehte hain aur har
   shakhs apne username/password se hi andar aata hai.
3. **Pehla owner account** host ke Environment Variables se banta hai (host par command line nahi hoti):

| Naam | Value |
|---|---|
| `SESSION_SECRET` | 32+ random characters (upar wali command) |
| `STAFF_USERNAME` | Malik ka username, e.g. `owner` |
| `STAFF_NAME` | Malik ka naam |
| `STAFF_PASSWORD` | Kam az kam 12 characters. Sirf pehli dafa ke liye. |

   Deploy ke baad logs mein `First owner account created` aayega. Us ke baad **`STAFF_PASSWORD` host ki settings
   se hata dein**. Account pehle se ho to yeh variables kuch nahi badalte, yani password is tarah reset nahi hota.
4. Link khol kar owner se sign in karein, phir **Admin → Staff Logins** se waiter, kitchen, cashier ke logins banayein.
   Har device (tablet, phone, PC) par wohi link khulta hai.
5. **Backup:** host ki disk ka snapshot/backup on rakhein. `/data` hi sara restaurant hai.

Internet band ho to hosted link nahi khulta. Jahan internet ka bharosa na ho wahan `desktop/` wali Windows app
counter PC par lagayein (README dekhein): woh internet ke baghair chalti hai.

## Yaad rakhein

- Yeh **demo** mode hai: jis ke paas link aur code hai woh Admin bhi khol sakta hai. Is mein asli restaurant
  ka data na rakhein. Asli install ke liye `HOSTED_DEMO` hata kar Admin → Staff Logins se logins banayein.
- Demo ka data browser + server dono mein hota hai. Naye browser mein sample menu/members khud ban jate hain.
- Naya code dikhana ho to GitHub par push karein; host khud dobara deploy kar deta hai.
- `live-site/` folder purani alag copy hai, is deploy ka hissa nahi.
