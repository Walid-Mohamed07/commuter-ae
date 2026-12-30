const mongoose = require('mongoose');

const driverSchema = new mongoose.Schema({}, { strict: false });
const Driver = mongoose.model('Driver', driverSchema);

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/commuter';
const driverNumber = parseInt(process.argv[2]);
const amount = parseFloat(process.argv[3]);

if (!driverNumber || !amount) {
  console.error('Usage: node add-wallet-balance.js <driverNumber> <amount>');
  process.exit(1);
}

mongoose.connect(MONGODB_URI).then(async () => {
  const driver = await Driver.findOne({ driverNumber });

  if (!driver) {
    console.log(`❌ Driver #${driverNumber} not found`);
    process.exit(1);
  }

  driver.wallet = driver.wallet || {};
  const oldBalance = driver.wallet.balance || 0;
  driver.wallet.balance = oldBalance + amount;
  driver.wallet.totalEarnings = (driver.wallet.totalEarnings || 0) + amount;

  await driver.save();

  console.log(`✅ Added ${amount} EGP to Driver #${driverNumber} wallet`);
  console.log(`Old balance: ${oldBalance} EGP`);
  console.log(`New balance: ${driver.wallet.balance} EGP`);
  console.log(`Total earnings: ${driver.wallet.totalEarnings} EGP`);

  process.exit(0);
}).catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
