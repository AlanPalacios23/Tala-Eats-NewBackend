/** Internal customer account space. Every operation checks consent and linked identity.
 * Address data is returned to a trusted UI host only, not to chat or an AI model.
 */
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {listMyAddresses,saveMyAddress,updateMyAddress,setMyDefaultAddress,deleteMyAddress,readMyPreferences,updateMyPreferences,type AddressInput} from '../../users/src/private-profile.js';
import {updateAuthenticatedProfile} from '../../users/src/auth.js';
type Config=Parameters<typeof readTelegramExistingAccountLab>[0];
type Proof={initData:string;sessionToken:string};
async function auth(c:Config,p:Proof){
 const profile=await readTelegramExistingAccountLab(c,p);
 return {profile,session:{sessionToken:p.sessionToken,secret:c.usersPasswordPepper}};
}
export async function readTelegramCustomerSpaceLab(c:Config,p:Proof){
 const {profile,session}=await auth(c,p);
 const [addresses,preferences]=await Promise.all([listMyAddresses(c.usersPool,session),readMyPreferences(c.usersPool,session)]);
 return {profile,addresses:addresses.addresses,preferences,testOnly:true as const,commercialReady:false as const};
}
export async function updateTelegramCustomerProfileLab(c:Config,p:Proof&{displayName:string;expectedVersion:number;idempotencyKey:string}){
 const {session}=await auth(c,p);
 const r=await updateAuthenticatedProfile(c.usersPool,{...session,displayName:p.displayName,expectedVersion:p.expectedVersion,idempotencyKey:p.idempotencyKey});
 return {displayName:r.user.displayName,version:r.user.version,replayed:r.replayed,testOnly:true as const};
}
function demoAddress(a:AddressInput){
 if(a?.city?.trim().toLowerCase()!=='tala'||!a?.label?.startsWith('DEMO ')||!a?.street?.startsWith('Calle de prueba '))throw Error('TELEGRAM_SYNTHETIC_ADDRESS_REQUIRED');
 return a;
}
export async function saveTelegramAddressLab(c:Config,p:Proof&{address:AddressInput;idempotencyKey:string}){
 const {session}=await auth(c,p);
 return saveMyAddress(c.usersPool,{...session,address:demoAddress(p.address),idempotencyKey:p.idempotencyKey});
}
export async function updateTelegramAddressLab(c:Config,p:Proof&{addressId:string;address:AddressInput;expectedVersion:number}){
 const {session}=await auth(c,p);
 return updateMyAddress(c.usersPool,{...session,addressId:p.addressId,address:demoAddress(p.address),expectedVersion:p.expectedVersion});
}
export async function defaultTelegramAddressLab(c:Config,p:Proof&{addressId:string}){
 const {session}=await auth(c,p);
 return setMyDefaultAddress(c.usersPool,{...session,addressId:p.addressId});
}
export async function deleteTelegramAddressLab(c:Config,p:Proof&{addressId:string}){
 const {session}=await auth(c,p);
 return deleteMyAddress(c.usersPool,{...session,addressId:p.addressId});
}
export async function updateTelegramPreferencesLab(c:Config,p:Proof&{locale:string;marketingOptIn:boolean}){
 const {session}=await auth(c,p);
 return updateMyPreferences(c.usersPool,{...session,locale:p.locale,marketingOptIn:p.marketingOptIn});
}
