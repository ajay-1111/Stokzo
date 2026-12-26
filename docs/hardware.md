# Shop hardware, for complete beginners

You do not need to buy anything new. Stokzo works with the equipment most shops already have. This guide says what each thing is, what it does, and how to connect it. The app has the same steps under **Devices**, and checks each one for you.

## The whole picture

```
Barcode scanner ──types the number──▶  Till (any screen with a browser)  ◀──▶  Stokzo
                                          │                    │
                                   what to print          the amount
                                          ▼                    ▼
                                   Receipt printer        Card machine ──▶ the customer's bank
                                          │
                                   one electric click
                                          ▼
                                     Cash drawer
```

Remember three things:

1. The **till** is only a screen.
2. The **printer** opens the **drawer**. The till never talks to the drawer.
3. The **card machine** talks to the bank. Stokzo only tells it how much.

## 1. The till

**What it is:** the screen staff use. A touch till from HP, Elo or Sunmi is just a computer in a stronger case.

**What works:** Windows, Android, iPad, Mac, Chromebook or Linux, with an up-to-date Chrome, Edge, Safari or Firefox. For a printer plugged straight into the till, use Chrome or Edge.

**Connect it:**

1. Open the browser and go to your Stokzo address.
2. Install it, so it gets its own icon and opens without internet. In Edge or Chrome press *Install on this device*, or the small install picture in the address bar. On an iPad: *Share*, *Add to Home Screen*.
3. Sign in.

The [design document](lld.html), under *Put it on a till, as an app*, has every step for Windows, Android, iPad, Mac, Chromebook and Linux: how to open it by itself in the morning, and how to stop staff leaving it. The same guide is in the app under **Devices**.

**What will not work:** a closed cash register that only runs its maker's program, and has no browser.

## 2. The barcode scanner

**What it is:** a very fast keyboard. It reads the black lines, types the number, and presses Enter.

| Yours has | Do this |
| --- | --- |
| A USB cable | Plug it in. That is all |
| A small USB stick | Plug the stick in and switch the scanner on |
| Bluetooth | Scan the pairing code in its leaflet, then choose it in the till's Bluetooth settings |
| Nothing: you have no scanner | Press the camera button on the Till screen |

**Check it:** open **Devices**, *Scanner*, and scan any can. Stokzo learns how your scanner types.

**Nothing happens?** Open a blank note and scan. If no number appears, the scanner is in the wrong mode. Scan the code called "USB keyboard" or "HID" in its leaflet.

## 3. The receipt printer

**What it is:** a small printer that uses heat instead of ink. It understands a simple language called **ESC/POS**. Nearly all receipt printers speak it: Epson, Bixolon, Citizen, Xprinter, Munbyn and many more.

**Watch out:** some Star printers, such as the TSP100, only speak Star's own language. They will not work unless the manual shows an ESC/POS mode.

| How it is plugged in | Do this in **Devices**, *Printer and drawer* |
| --- | --- |
| USB cable to an Android, Mac, Chromebook or Linux till | Press *USB cable to this till* and pick it from the list |
| Bluetooth or a serial cable | Pair it in the till's settings, then press *Bluetooth or serial cable* |
| Network cable or Wi-Fi | Start the print helper, then press *Look on the shop network* |
| USB cable to a Windows till | Try *USB cable to this till*. If Windows refuses, share the printer in Windows and use the print helper |
| An iPad | Use a network printer and the print helper on any other computer in the shop |

**The print helper** is a small program that runs on one computer in the shop. Websites are not allowed to look around your network, so the helper does it for them. It only ever talks to printers.

**Check it:** press *Print a test page*.

## 4. The cash drawer

**What it is:** a metal box with a spring. It has no brain. An electric click on its cable makes it pop open.

**Connect it:** its cable looks like a phone cable. Push it into the socket marked **DK** or **drawer** on the back of the **printer**. Never into the till, a phone socket or a network socket.

**Check it:** press *Open the drawer*. If it stays shut, press *Try the other socket*. If neither works, turn the key: it may be locked.

A drawer with only a USB plug needs its own trigger box and will not work by itself.

## 5. The card machine

**What it is:** the machine the customer taps. It belongs to your card company, which pays the money into your bank. Stokzo never sees the card number.

There are two ways to use one:

**The amount goes across by itself.** Staff press Card, and the machine shows the price.

| Machine | What you copy from your account |
| --- | --- |
| Dojo | A key starting `sk_prod_`. Turn on *Pay at counter* on the machine |
| SumUp Solo | An API key, merchant code, App ID and affiliate key |
| Square Terminal | An access token |
| Revolut Terminal | A secret key and a location ID |
| Stripe reader | A restricted key |

**Staff type the amount in.** This works with **every** card machine in the UK: Zettle, Worldpay, Barclaycard, Teya, myPOS, takepayments, Tide, Clover and all the rest. Stokzo shows the amount in big numbers, staff type it, the customer taps, and staff press *Machine says approved*. There is nothing to connect.

**Where things stand:** the five linked machines were built from each company's published instructions and tested against stand-ins, never yet with a real machine. Test yours with a small payment and a refund before you rely on it. Real Dojo payments also need Dojo to approve Stokzo as a partner first.

## 6. Labels, scales and the customer screen

- **Shelf labels** print on ordinary A4 label sheets from any office printer.
- **Electronic shelf labels** show a new price by themselves. In **Set up > Shelf labels**, type the address and key from your label supplier. Any system that takes a web request works.
- **Self-checkout:** any tablet or till, a scanner, and a linked card machine. Allow it in **Set up > Self-checkout**, then press *Self-checkout* on the till. Staff type a PIN to start it, to check an age, and to close it. Lock the device to the app as well: Guided Access on an iPad, screen pinning on Android.
- **Customer screen:** shows the customer each item, what they save, and how to pay. There are two ways:
  1. **A second monitor.** Plug it into the till. Open the menu behind your name, choose *Customer screen*, then *A second monitor*, and drag the new window across. Press F11 to fill the screen.
  2. **Any tablet.** Choose *A tablet or another computer*. Point the tablet's camera at the code, or type the number. It follows that till from then on. Keep it plugged in, and lock it to the page the same way as self-checkout.

  The owner chooses what it shows under *What it shows*. A touch screen is best, because customers can then type their own number for points.
- **Weighing scale:** only for shops that sell loose things. There are three ways:
  1. **Any scale.** Read the weight and type it into the till.
  2. **A scale with a USB or serial cable.** In **Devices > Scale**, pick its kind and the cable. The till then reads the weight by itself. It needs Chrome or Edge on a computer. The kinds it knows are Mettler Toledo 8217, NCI (many Avery Berkel and Weigh-Tronix scales), and scales that send the weight all the time.
  3. **A scale that prints labels.** Put the scale's product number (PLU) on the product in Stock, then scan the label like any barcode.

  These were built from the makers' published instructions and have not been tried with a real scale yet. By law, a scale used for selling must be approved for trade. Your local Trading Standards office can help.
- **Lottery and PayPoint terminals** stay as they are. Stokzo does not connect to them. Staff also type the amount into the till, so the drawer adds up.

## 7. Fridge sensors and cameras

- **Fridge sensor:** a small thermometer with Wi-Fi. Buy one whose app can "call a web address" or "send a webhook". In **Checks > Fridges**, add the fridge and give the sensor a name. Then press *Get its address* and paste it into the sensor's app, with its own field for the temperature. Stokzo tells you if the fridge stays too warm for 30 minutes, or if the sensor goes quiet.
- **Cameras:** Stokzo does not record or keep video. In **Checks > Cameras**, list your cameras. If your recorder has a web page that can start at a time, ask your installer for its address and put `{camera}` and `{start}` where they go. Otherwise Stokzo shows the exact time to type into the recorder.
- **A sign:** the law asks for a clear sign if you have cameras. There are words for one in **Plan and terms > Notices for your shop**.

None of these has been tried with a real sensor or recorder yet.

## 8. Alerts on your phone

Open **My work > Alerts** on the phone itself, tick what you want, and allow notifications. On an iPhone or iPad, first put Stokzo on the Home Screen and open it from there.

## The first day, in order

1. Till, then scanner, then printer, then drawer, then card machine.
2. One real sale in cash, and one by card.
3. Refund both, so your takings are right.

## Something new comes out next year

Nothing needs programming.

**A new till, scanner or printer:** add a line to [`config/devices.json`](../config/devices.json). It appears on the home page and in the guide.

**A new scale:** add what it says to [`config/scales.json`](../config/scales.json).

**A new card machine:** if its company publishes instructions, copy a file in [`config/card-machines`](../config/card-machines) and change the addresses:

```jsonc
{
  "name": "newbrand", "title": "New Brand", "about": "One sentence for the owner.",
  "fields": [{ "name": "key", "label": "API key", "type": "password", "secret": true }], // the boxes the owner fills in
  "url": { "live": "https://api.newbrand.example" },
  "headers": { "Authorization": "Bearer {key}" },
  "machines": { "get": "/readers", "list": "items", "id": "id", "name": "name" },          // which machines are on the account
  "start": [{ "post": "/checkouts", "body": { "amount": "{amount}", "reader": "{machineId}", "reference": "{id}" }, "keep": { "payment": "id" } }],
  "check": { "get": "/checkouts/{payment}", "status": "status", "approved": ["PAID"], "declined": ["FAILED", "CANCELLED"] },
  "cancel": { "post": "/checkouts/{payment}/cancel" },
  "refund": { "post": "/checkouts/{payment}/refunds", "body": { "amount": "{amount}" }, "id": "id", "repeatable": false }
}
```

Then add `"use": "newbrand"` to its line in `config/devices.json` and restart. The rules about money are the same for every brand and are not in the file: an unclear answer is never called declined, and a refund is never sent twice without a warning. A file with a mistake stops the server from starting and says what is wrong.

Never put a key in these files. Owners type keys into the app, where they are encrypted.
