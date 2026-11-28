import React from 'react';
import { Calculator, FileText, Wallet, BarChart3, Shield, Users, Smartphone, Globe } from 'lucide-react';

const ServicesPage = () => {
  const services = [
    {
      icon: Calculator,
      title: 'Farm Rating',
      description: 'A low, medium or high risk rating built from your soil, satellite and farm data',
      features: ['Soil health assessment', 'Satellite crop monitoring', 'Comparison with model farms', 'Repayment record']
    },
    {
      icon: FileText,
      title: 'Farm Reports',
      description: 'A downloadable report with soil, satellite, yield and repayment information',
      features: ['Soil test results', 'Satellite crop health', 'Field map', 'Suggested credit limit']
    },
    {
      icon: Wallet,
      title: 'Supply and Repayment Tracking',
      description: 'Suppliers offer inputs, farmers accept, and repayments are recorded in one place',
      features: ['Offers and acceptance', 'Delivery records', 'Repayment tracking', 'A rating that improves with good repayment']
    },
    {
      icon: BarChart3,
      title: 'Yield Estimation',
      description: 'Satellite-based crop monitoring and yield prediction services',
      features: ['Satellite imagery', 'NDVI analysis', 'Growth monitoring', 'Harvest forecasting']
    },
    {
      icon: Shield,
      title: 'Insurance Guidance',
      description: 'Connect farmers with appropriate agricultural insurance products',
      features: ['Insurance matching', 'Risk coverage', 'Claims support', 'Premium optimization']
    },
    {
      icon: Users,
      title: 'Cooperative Support',
      description: 'Tools and resources for farmer cooperatives and group lending',
      features: ['Group management', 'Collective bargaining', 'Bulk purchasing', 'Shared resources']
    }
  ];

  const features = [
    {
      icon: Smartphone,
      title: 'Mobile-First Design',
      description: 'Accessible on any device, optimized for mobile use in rural areas'
    },
    {
      icon: Globe,
      title: 'Multi-Language Support',
      description: 'Available in English, Twi, Ewe, Hausa, and Dagbani'
    },
    {
      icon: Shield,
      title: 'Data Security',
      description: 'Everyone sees only what they need. Suppliers are approved before they can see any farmer.'
    }
  ];

  return (
    <div className="min-h-screen">
      {/* Hero Section */}
      <section className="bg-gradient-to-r from-green-600 to-emerald-700 text-white py-20">
        <div className="container mx-auto px-4 text-center">
          <h1 className="text-4xl md:text-5xl font-bold mb-6">Our Services</h1>
          <p className="text-xl md:text-2xl max-w-3xl mx-auto">
            Farm ratings, supplier matching and repayment tracking for Ghana
          </p>
        </div>
      </section>

      {/* Services Grid */}
      <section className="py-16 bg-white">
        <div className="container mx-auto px-4">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-gray-800 mb-4">What We Offer</h2>
            <p className="text-lg text-gray-600 max-w-2xl mx-auto">
              Everything farmers and input suppliers need to trade on trust
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {services.map((service, index) => {
              const Icon = service.icon;
              return (
                <div key={index} className="bg-white border border-gray-200 rounded-lg p-6 hover:shadow-lg transition-shadow">
                  <div className="flex items-center mb-4">
                    <div className="w-12 h-12 bg-green-100 rounded-lg flex items-center justify-center mr-4">
                      <Icon className="w-6 h-6 text-green-600" />
                    </div>
                    <h3 className="text-xl font-semibold text-gray-800">{service.title}</h3>
                  </div>
                  <p className="text-gray-600 mb-4">{service.description}</p>
                  <ul className="space-y-2">
                    {service.features.map((feature, featureIndex) => (
                      <li key={featureIndex} className="flex items-center text-sm text-gray-600">
                        <span className="w-2 h-2 bg-green-500 rounded-full mr-2"></span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Platform Features */}
      <section className="py-16 bg-gray-50">
        <div className="container mx-auto px-4">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-gray-800 mb-4">Platform Features</h2>
            <p className="text-lg text-gray-600 max-w-2xl mx-auto">
              Built with farmers in mind, our platform is accessible, secure, and easy to use
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {features.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <div key={index} className="bg-white rounded-lg p-8 text-center shadow-md">
                  <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Icon className="w-8 h-8 text-green-600" />
                  </div>
                  <h3 className="text-xl font-semibold text-gray-800 mb-3">{feature.title}</h3>
                  <p className="text-gray-600">{feature.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-16 bg-green-600 text-white">
        <div className="container mx-auto px-4 text-center">
          <h2 className="text-3xl font-bold mb-4">Ready to Get Started?</h2>
          <p className="text-xl mb-8 max-w-2xl mx-auto">
            Create your free account to see your rating and get offers from input suppliers
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <a
              href="/register"
              className="bg-white text-green-600 px-8 py-3 rounded-lg font-semibold hover:bg-gray-100 transition-colors"
            >
              Create Account
            </a>
            <a
              href="/contact"
              className="border-2 border-white text-white px-8 py-3 rounded-lg font-semibold hover:bg-white hover:text-green-600 transition-colors"
            >
              Contact Us
            </a>
          </div>
        </div>
      </section>
    </div>
  );
};

export default ServicesPage;