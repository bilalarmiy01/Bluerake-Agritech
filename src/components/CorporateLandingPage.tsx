import React from 'react';
import CorporateNavbar from './CorporateNavbar';
import HeroDataVisualization from './HeroDataVisualization';
import LeadershipProfileCard from './LeadershipProfileCard';
import ProductGatewayCard from './ProductGatewayCard';
import { FlaskConical, Satellite, UserCheck, TrendingUp } from 'lucide-react';

export default function CorporateLandingPage() {
  return (
    <div className="min-h-screen">
      <CorporateNavbar />
      
      <main>
        <HeroDataVisualization />

        {/* What we do */}
        <section id="about" className="py-16 bg-white relative overflow-hidden">
          <div className="absolute top-0 right-0 w-1/3 h-full bg-gradient-to-l from-green-50 to-transparent opacity-50"></div>
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
            <div className="text-center max-w-4xl mx-auto">
              <span className="inline-block py-1 px-3 rounded-full bg-green-100 text-green-800 text-sm font-bold tracking-widest uppercase mb-4">What we do</span>
              <h3 className="text-3xl md:text-4xl lg:text-5xl font-extrabold text-gray-900 mb-5 leading-tight tracking-tight">Farm ratings for <span className="text-bluerake-emerald">input credit</span> in Ghana</h3>
              <p className="text-lg md:text-xl text-gray-700 leading-relaxed">
                BlueRake rates registered farms so input suppliers can decide who to supply with seed, fertilizer and tools on credit. BlueRake does not lend or supply inputs. It provides the rating and the record.
              </p>
            </div>
            <div className="mt-10 grid md:grid-cols-2 gap-6 max-w-5xl mx-auto">
              <div className="bg-white rounded-2xl border border-gray-100 shadow-lg p-6">
                <h4 className="text-xl font-bold text-gray-900 mb-2">For farmers</h4>
                <p className="text-gray-700 leading-relaxed">Register your farm and get a clear rating, with what would improve it. Every repayment builds a record you can see.</p>
              </div>
              <div className="bg-white rounded-2xl border border-gray-100 shadow-lg p-6">
                <h4 className="text-xl font-bold text-gray-900 mb-2">For input suppliers</h4>
                <p className="text-gray-700 leading-relaxed">Browse rated farmers, open or download a farm report, make an offer, and record deliveries and repayments in one place.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Product Gateway Section */}
        <section className="py-16 bg-gray-50 border-y border-gray-100 relative">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="mb-10 text-center">
              <span className="inline-block py-1 px-3 rounded-full bg-blue-100 text-blue-800 text-sm font-bold tracking-widest uppercase mb-4">The platform</span>
              <h3 className="text-3xl md:text-4xl font-extrabold text-gray-900 tracking-tight">Rating and supply, in one place</h3>
            </div>
            
            <ProductGatewayCard />
          </div>
        </section>

        {/* How the rating works */}
        <section id="tech" className="py-16 bg-[#0A1128] text-white relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-full bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-5"></div>
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
            <div className="mb-10 text-center">
              <span className="inline-block py-1 px-3 rounded-full bg-white/10 text-green-400 text-sm font-bold tracking-widest uppercase mb-4 border border-white/10">How it works</span>
              <h3 className="text-3xl md:text-4xl font-extrabold tracking-tight">What goes into a rating</h3>
              <p className="mt-4 max-w-2xl mx-auto text-gray-300 text-lg">Each rating combines the farmer&apos;s own answers with four checks.</p>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="bg-white/5 border border-white/10 p-6 rounded-3xl hover:bg-white/10 hover:border-green-400/30 hover:-translate-y-2 transition-all duration-300 shadow-2xl">
                <div className="bg-green-400/20 w-12 h-12 rounded-2xl flex items-center justify-center mb-5">
                  <FlaskConical className="w-6 h-6 text-green-400" />
                </div>
                <h4 className="text-xl font-bold mb-3">Soil tests</h4>
                <p className="text-gray-400 text-base leading-relaxed">Soil results for each farm, such as pH and nutrient levels, show how well the land can support the crop.</p>
              </div>
              <div className="bg-white/5 border border-white/10 p-6 rounded-3xl hover:bg-white/10 hover:border-blue-400/30 hover:-translate-y-2 transition-all duration-300 shadow-2xl">
                <div className="bg-blue-400/20 w-12 h-12 rounded-2xl flex items-center justify-center mb-5">
                  <Satellite className="w-6 h-6 text-blue-400" />
                </div>
                <h4 className="text-xl font-bold mb-3">Satellite checks</h4>
                <p className="text-gray-400 text-base leading-relaxed">Satellite observation and field maps confirm where each field is and how large it is.</p>
              </div>
              <div className="bg-white/5 border border-white/10 p-6 rounded-3xl hover:bg-white/10 hover:border-orange-400/30 hover:-translate-y-2 transition-all duration-300 shadow-2xl">
                <div className="bg-orange-400/20 w-12 h-12 rounded-2xl flex items-center justify-center mb-5">
                  <UserCheck className="w-6 h-6 text-orange-400" />
                </div>
                <h4 className="text-xl font-bold mb-3">Agricultural advisor review</h4>
                <p className="text-gray-400 text-base leading-relaxed">An agricultural advisor reviews the farm and adds what they find to the rating.</p>
              </div>
              <div className="bg-white/5 border border-white/10 p-6 rounded-3xl hover:bg-white/10 hover:border-purple-400/30 hover:-translate-y-2 transition-all duration-300 shadow-2xl">
                <div className="bg-purple-400/20 w-12 h-12 rounded-2xl flex items-center justify-center mb-5">
                  <TrendingUp className="w-6 h-6 text-purple-400" />
                </div>
                <h4 className="text-xl font-bold mb-3">Repayment record</h4>
                <p className="text-gray-400 text-base leading-relaxed">Every supply that is repaid, or overdue, moves the rating up or down, so it stays current.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Leadership Section */}
        <section id="leadership" className="py-14 bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10">
              <h2 className="text-sm font-bold tracking-wider text-bluerake-emerald uppercase mb-2">The Core Team</h2>
              <h3 className="text-3xl md:text-4xl font-bold text-gray-900">Leadership</h3>
            </div>
            
            <div className="grid md:grid-cols-3 gap-8 max-w-6xl mx-auto">
              <LeadershipProfileCard 
                name="Mailitafi Abdullahi Mailitafi"
                title="Co-founder & Agricultural Innovation Lead"
                bio="In charge of bridging farming practices to the fintech ecosystem."
                imageUrl="/team/mailitafi.jpg"
                linkedin="https://linkedin.com"
              />
              <LeadershipProfileCard 
                name="Ishmeal Amoah"
                title="Co-founder & Agricultural Innovation Lead"
                bio="PhD in Soil and Water Engineering | Climate change adaptation (indigenous weather forecasting) | Agricultural water management."
                imageUrl="/team/ishmeal.jpg"
                linkedin="https://linkedin.com"
              />
              <LeadershipProfileCard 
                name="Maame Adwoa Safoa Amoah"
                title="Agronomy & Sustainability Lead"
                bio="MSc Organic Agriculture and Food Systems."
                imageUrl="/team/maame.jpg"
                linkedin="https://linkedin.com"
              />
            </div>
          </div>
        </section>
      </main>

      {/* Global Footer */}
      <footer className="bg-gray-900 text-gray-400 py-12 border-t border-gray-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div className="col-span-1 md:col-span-2">
            <div className="flex items-center gap-2 mb-4">
              <span className="font-bold text-xl tracking-tight text-white">
                BlueRake<span className="text-bluerake-emerald">AgriTech</span>
              </span>
            </div>
            <p className="text-sm max-w-xs">
              Helping farmers get the inputs they need through data intelligence and satellite observation.
            </p>
          </div>
          <div>
            <h4 className="text-white font-semibold mb-4">Platform</h4>
            <ul className="space-y-2 text-sm">
              <li><a href="/BlueRakeAgriTech" target="_blank" rel="noopener noreferrer" className="hover:text-white transition-colors">BlueRakeAgriTech Ghana</a></li>
            </ul>
          </div>
          <div>
            <h4 className="text-white font-semibold mb-4">Company</h4>
            <ul className="space-y-2 text-sm">
              <li><a href="#" className="hover:text-white transition-colors">Privacy Policy</a></li>
              <li><a href="#" className="hover:text-white transition-colors">Contact</a></li>
            </ul>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 pt-6 border-t border-gray-800 text-sm text-center">
          © {new Date().getFullYear()} BlueRake AgriTech. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
